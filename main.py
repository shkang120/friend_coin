import math
from fastapi import FastAPI, UploadFile, File, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import traceback
from pydantic import BaseModel, Field
from pymongo import MongoClient
import os
import httpx
import uuid
import secrets
import string
import random
from dotenv import load_dotenv
from datetime import datetime, timedelta
from pywebpush import webpush, WebPushException
import json
import base64
import re
from urllib.parse import urlparse
import asyncio
from pymongo import ReturnDocument
from contextlib import asynccontextmanager
from google.oauth2 import id_token
from google.auth.transport import requests as google_requests

load_dotenv()

# 🔥 추가된 부분: 백그라운드 작업을 관리하는 Lifespan 매니저
@asynccontextmanager
async def lifespan(app: FastAPI):
    # 서버가 시작될 때 스케줄러 태스크 실행
    try: await asyncio.to_thread(repair_missing_start_price)  # 시작 주가가 빠진 계정 고치기 (한 번만)
    except Exception as e: print(f"Repair Error: {e}")
    task = asyncio.create_task(run_background_scheduler())
    yield
    # 서버가 종료될 때 태스크 취소
    task.cancel()

# 기존 app = FastAPI() 를 아래와 같이 수정
app = FastAPI(lifespan=lifespan)

def mission_week_monday(kst_now: datetime) -> str:
    """미션 주간의 시작(가장 최근 월요일 08시, KST)의 날짜를 돌려줍니다. 월요일 08시 전이면 지난주 월요일."""
    days_since_monday = kst_now.weekday()
    if days_since_monday == 0 and kst_now.hour < 8: days_since_monday = 7
    return (kst_now - timedelta(days=days_since_monday)).strftime("%Y-%m-%d")


def mission_for_client(mission, my_email: str):
    """화면의 미션 카드에 필요한 정보만 골라, 마감 시각과 내 기여도를 붙여 돌려줍니다."""
    if not mission: return None
    week_start = datetime.strptime(mission_week_monday(datetime.utcnow() + timedelta(hours=9)), "%Y-%m-%d")
    ends_at_utc = week_start + timedelta(days=7, hours=8) - timedelta(hours=9)  # 다음 월요일 08:00 KST
    contributions = mission.get("contributions", {})
    return {
        "type": mission.get("type"), "name": mission.get("name"), "description": mission.get("description"),
        "unit": mission.get("unit") or next((m.get("unit", "회") for m in MISSIONS_POOL if m["type"] == mission.get("type")), "회"),
        "target_score": mission.get("target_score", 1), "total_score": mission.get("total_score", 0),
        "reward_points": mission.get("reward_points", 0), "reward_tickets": mission.get("reward_tickets", 0),
        "contributions": contributions, "my_contribution": contributions.get(my_email, 0),
        "ends_at": ends_at_utc.isoformat() + "Z",
    }


def scheduler_tick():
    """만료된 악평·재판 처리, 재상장 자동 상정, 제비뽑기 마감, 주간 미션 정산을 한 번 실행합니다.
    (DB 작업이 오래 걸려도 다른 요청이 멈추지 않도록 별도 스레드에서 돌립니다)"""
    ensure_day_open()  # 주가를 바꾸기 전에 오늘 00시 주가부터 저장
    kst_now = datetime.utcnow() + timedelta(hours=9)

    kst_today_str = kst_now.strftime("%Y-%m-%d")
    sys_data = db["system"].find_one({"_id": "global"}) or {}
    
    # 오늘 날짜의 이벤트가 아직 안 뽑혔다면 새로 추첨!
    if sys_data.get("daily_event_date") != kst_today_str:
        events = [
            {"id": "bull", "msg": "🐂 [불장] 오늘 하루 출석체크 보상이 3배(150p)로 폭등합니다!"},
            {"id": "bear", "msg": "🐻 [베어 마켓] 오늘 하루 악평 피격 시 주가 하락폭이 1.5배 증가합니다!"},
            {"id": "angel", "msg": "👼 [천사의 날] 오늘 하루 호평 시 주가 상승폭이 1.5배 증가합니다!"},
            {"id": "none", "msg": "☁️ [평온한 하루] 오늘은 특별한 경제 이벤트가 없습니다."}
        ]
        today_event = random.choice(events)
        db["system"].update_one(
            {"_id": "global"},
            {"$set": {
                "daily_event_date": kst_today_str,
                "daily_event_id": today_event["id"],
                "daily_event_msg": today_event["msg"]
            }},
            upsert=True
        )
    
    # 1. 만료된 악평(pending_evals) 검사 및 강제 수락
    #    대기열에서 먼저 꺼낸($pull) 경우에만 반영해서, 같은 순간 '승인'을 눌러도 두 번 깎이지 않아요.
    time_str = kst_now.strftime("%m.%d %H:%M")
    cut_24h = (datetime.utcnow() - timedelta(hours=24)).isoformat()
    for user in db["users"].find({"profile.pending_evals": {"$elemMatch": {"timestamp": {"$lt": cut_24h}}}}, {"profile.pending_evals": 1}):
        email = user["_id"]
        for e in user.get("profile", {}).get("pending_evals", []):
            if e.get("timestamp", "") >= cut_24h: continue
            claim = db["users"].update_one({"_id": email, "profile.pending_evals.id": e["id"]},
                                           {"$pull": {"profile.pending_evals": {"id": e["id"]}}})
            if claim.modified_count == 0: continue
            apply_bad_eval(email, e, time_str, f"⏳ [자동 수락] 24시간 무응답으로 {e['evaluator_name']}님의 악평 강제 승인 (-{pct_str(bad_pct(e))}% 적용)")
            send_push_notification(email, "⏳ 악평 자동 수락", "24시간이 경과하여 악평이 자동 반영되었습니다.")

    # 2. 만료된 재판(agendas) 검사 및 강제 종결
    #    24시간 지난 진행 중 재판은 가결 처리(안건을 닫는 데 성공한 경우에만 집행), 48시간 지난 기록은 삭제
    cut_48h = (datetime.utcnow() - timedelta(hours=48)).isoformat()
    for room in db["rooms"].find({"agendas": {"$elemMatch": {"status": "active", "created_at": {"$lt": cut_24h}}}}, {"agendas": 1}):
        for a in room.get("agendas", []):
            if a.get("status") != "active" or a.get("created_at", "") >= cut_24h: continue
            # 내보내기·상장폐지는 24시간 안에 과반 찬성이 없으면 부결, 나머지는 기존처럼 가결
            if a.get("type") in ("kick", "delist"):
                if close_agenda(room["_id"], a["id"], "rejected"):
                    execute_rejection(a, time_str)
            elif close_agenda(room["_id"], a["id"], "resolved"):
                execute_verdict(room["_id"], a, time_str, auto=True)
    db["rooms"].update_many({"agendas.created_at": {"$lt": cut_48h}}, {"$pull": {"agendas": {"created_at": {"$lt": cut_48h}}}})

    # 📉 주가에 맞춰 최고·최저가와 나락 상태를 갱신하고, 나락 30일이 지난 사람은 상장폐지 투표를 열어요
    sync_price_state()
    open_due_delist_votes(datetime.utcnow())

    # 🌱 상장폐지 7일이 지난 사람은 재상장 투표를 자동으로 열어요
    open_due_revivals(datetime.utcnow())

    # 🎟️ 24시간 지난 제비뽑기는 남은 제비를 자동으로 나눠주고 마감합니다
    expire_before = (datetime.utcnow() - timedelta(hours=MINIGAME_DRAW_HOURS)).isoformat()
    for room in db["rooms"].find({"minigames": {"$elemMatch": {"type": "draw", "status": "open", "created_at": {"$lt": expire_before}}}}, {"minigames": 1}):
        for g in room.get("minigames", []):
            if g.get("type") == "draw" and g.get("status") == "open" and g.get("created_at", "") < expire_before:
                finish_draw(room["_id"], g, auto=True)

    # 🔥 3. 주간 클럽 미션 정산 및 신규 할당
    #    '오늘이 월요일인가'가 아니라 '이번 주 월요일 08시가 지났는데 아직 갱신 안 했나'로 검사합니다.
    #    (무료 서버가 월요일 내내 잠들어 있어도, 그 주에 처음 깨어났을 때 갱신·정산됩니다)
    current_monday_str = mission_week_monday(kst_now)
    
    # 이번 주 월요일에 이미 미션 갱신을 완료했는지 확인 (중복 방지)
    if sys_data.get("last_mission_reset_date") != current_monday_str:
        
        for room in db["rooms"].find():
            members = room.get("members", [])

            # [A] 지난주 미션 정산 + 클럽 랭킹 점수 누적
            #     (주중에 인원이 1명으로 줄어도 적금 원금은 돌려줘야 하므로, 인원 검사보다 먼저 정산합니다)
            current_mission = room.get("current_mission")
            if current_mission:
                settle_mission(room, current_mission, kst_now)

            if len(members) < 2:
                if current_mission: db["rooms"].update_one({"_id": room["_id"]}, {"$unset": {"current_mission": ""}})
                continue  # 1인 클럽은 미션에서 완전히 제외합니다.

            # [B] 신규 미션 무작위 할당 로직 (지난주와 같은 미션은 연속으로 나오지 않게)
            new_m = pick_next_mission(current_mission.get("type") if current_mission else None)
            target_score = mission_target(new_m, len(members))
            mission_doc = {
                "type": new_m["type"],
                "name": new_m["name"],
                "description": new_m["description"],
                "unit": new_m.get("unit", "회"),
                "target_score": target_score,
                "total_score": 0,
                "reward_points": int(new_m["reward_points"] * len(members)),
                "reward_tickets": int(new_m["reward_tickets"] * len(members)),
                "contributions": {m: 0 for m in members},
                "week_start": current_monday_str,
                "rev": 0,
            }
            db["rooms"].update_one({"_id": room["_id"]}, {"$set": {"current_mission": mission_doc}})

            # 신규 미션 시작 시스템 채팅
            goal_text = f"{target_score:,}{mission_doc['unit']}"
            db["rooms"].update_one({"_id": room["_id"]}, {"$push": {"messages": {"$each": [{"sender_email": "system", "sender_name": "시스템", "message": f"🔔 이번 주 주간 미션: [{new_m['name']}]\n목표: 클럽 합계 {goal_text}\n내용: {new_m['description']}", "is_megaphone": False, "timestamp": datetime.utcnow().isoformat()}], "$slice": -MAX_ROOM_MESSAGES}}})

        # 모든 방의 처리가 끝나면 글로벌 플래그 업데이트
        db["system"].update_one({"_id": "global"}, {"$set": {"last_mission_reset_date": current_monday_str}}, upsert=True)


async def run_background_scheduler():
    """10분마다 scheduler_tick을 별도 스레드에서 실행하는 봇"""
    while True:
        try:
            await asyncio.to_thread(scheduler_tick)
        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f"Scheduler Error: {e}")
        # 다음 검사까지 10분 대기 (서버가 켜지면 기다리지 않고 바로 첫 검사를 합니다)
        await asyncio.sleep(600)

@app.middleware("http")
async def catch_server_errors(request, call_next):
    """서버 오류가 나도 화면에 이유를 보여줄 수 있게 JSON으로 답하고, Render 로그에 자세한 내용을 남겨요.
    (그냥 두면 브라우저가 '통신 오류'로만 받아서 원인을 알 수 없어요. CORS보다 안쪽에 있어야 해서 CORS 등록보다 먼저 둡니다)"""
    try:
        if _day_open_done["date"] != kst_date_today(): await asyncio.to_thread(ensure_day_open)
        return await call_next(request)
    except Exception:
        print(f"Server Error on {request.url.path}:\n{traceback.format_exc()}")
        return JSONResponse({"status": "error", "message": "서버에서 오류가 났어요. 잠시 뒤 다시 시도해 주세요."}, status_code=500)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False, 
    allow_methods=["*"],
    allow_headers=["*"],
)

MONGO_URL = os.getenv("MONGO_URL")
client = MongoClient(MONGO_URL)
db = client["friend_coin_db"]

# 🔥 [신규 추가] VAPID 비공개 키 및 푸시 발송 함수
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY")
VAPID_CLAIMS = {"sub": "mailto:shkang04120@gmail.com"}

def send_push_notification(target_email: str, title: str, body: str):
    # 유저 DB에서 스마트폰 주소(push_subscription) 가져오기
    user = db["users"].find_one({"_id": target_email})
    if not user or "push_subscription" not in user:
        return False
    
    try:
        webpush(
            subscription_info=user["push_subscription"],
            data=json.dumps({"title": title, "body": body}),
            vapid_private_key=VAPID_PRIVATE_KEY,
            vapid_claims=VAPID_CLAIMS
        )
        return True
    except WebPushException as ex:
        # 유저가 알림을 차단했거나 앱을 지웠다면 DB에서 주소 삭제
        if ex.response and ex.response.status_code == 410:
            db["users"].update_one({"_id": target_email}, {"$unset": {"push_subscription": ""}})
        return False

# 🔥 상점 가격표 (1원 = 2p 환율 적용)
SHOP_PRICES = {
    "fund_pack": {"cash": 5000, "point_reward": 10000},
    "megaphone": {"point": 2000, "cash": 1000},
    "anon_ticket": {"point": 5000, "cash": 2500},
    "shield_ticket": {"point": 5000, "cash": 2500},
    "club_megaphone": {"point": 1000, "cash": 500},
    "nickname_color_ticket": {"point": 2000, "cash": 1000}
}

# 🔥 주간 클럽 미션 8종 풀 (인원수 비례 난이도 및 보상 밸런싱)
MISSIONS_POOL = [
    # base_target_per_user: 1인당 목표 (클럽 목표 = 1인당 목표 x 인원수), unit: 진행도 단위
    # 모든 미션은 '그 클럽 안에서 한 행동'만 셉니다. (다른 클럽에서 한 행동은 이 클럽 미션에 안 올라감)
    # fixed_target: 인원과 상관없이 고정된 클럽 목표 / enabled=False: 아직 기능이 없어 뽑히지 않는 미션
    {"type": "club_attendance", "name": "클럽 출석", "description": "매일 클럽에 들러 출석 버튼을 누르세요! 7일 개근하면 보상이 1.5배!", "base_target_per_user": 6, "unit": "회", "reward_points": 800, "reward_tickets": 0},
    {"type": "use_eval_tickets", "name": "냉혹한 평가", "description": "이 클럽 친구들에게 호평·악평권을 써서 주가를 흔들어 보세요!", "base_target_per_user": 3, "unit": "회", "reward_points": 1000, "reward_tickets": 1},
    {"type": "use_megaphone", "name": "확성기 플렉스", "description": "이 클럽 라운지에서 클럽 확성기로 시선을 사로잡으세요! (쓴 돈보다 더 돌려받아요)", "base_target_per_user": 1, "unit": "회", "reward_points": 1200, "reward_tickets": 0},
    {"type": "gamble_play", "name": "타짜의 품격", "description": "이 클럽 미니게임의 홀짝 도박에서 배팅하세요! 이기든 지든 한 판마다 올라가요.", "base_target_per_user": 20, "unit": "판", "reward_points": 1000, "reward_tickets": 0},
    {"type": "club_savings", "name": "클럽 적금", "description": "클럽 금고에 포인트를 모으세요! 한 사람은 목표의 절반까지, 하루 1,000p까지 넣을 수 있어요. 목표를 채우면 넣은 돈 + 이자 20%, 실패해도 원금은 돌려받아요.", "base_target_per_user": 2000, "unit": "p", "reward_points": 2400, "reward_tickets": 0},
    {"type": "all_attend_days", "name": "전원 출석의 날", "description": "클럽원 80% 이상이 클럽 출석한 날을 5일 만드세요! 보상은 각자 출석한 날 수만큼 나눠요.", "fixed_target": 5, "unit": "일", "reward_points": 1000, "reward_tickets": 0},
    {"type": "diverse_eval", "name": "골고루 평가", "description": "한 사람만 말고, 이 클럽의 여러 친구에게 골고루 평가권을 써보세요!", "base_target_per_user": 2, "unit": "명", "reward_points": 800, "reward_tickets": 0},
    {"type": "minigame_play", "name": "운명 공동체", "description": "클럽 미니게임에 참가하세요! (하루 1번만 인정)", "base_target_per_user": 3, "unit": "회", "reward_points": 800, "reward_tickets": 0},
]

PERFECT_ATTENDANCE_BONUS = 1.5   # 클럽 출석 미션: 7일 개근한 사람의 보상 배수
SAVINGS_MISSION = "club_savings"
SAVINGS_DAILY_LIMIT = 1000       # 클럽 적금: 한 사람이 한 클럽에 하루 최대 넣을 수 있는 금액
CLUB_ATTEND_REWARD = 20          # 클럽 출석 보상 (클럽당)
CLUB_ATTEND_REWARD_MAX = 3       # 하루에 클럽 출석 보상을 받을 수 있는 클럽 수


def mission_target(m: dict, member_count: int) -> int:
    """미션의 클럽 목표를 계산합니다. (고정 목표가 있으면 그대로, 아니면 1인 목표 x 인원)"""
    if m.get("fixed_target"): return int(m["fixed_target"])
    per_user = m["base_target_per_user"]
    if m["type"] == "diverse_eval": per_user = min(per_user, member_count - 1)  # 2인 클럽은 평가할 친구가 1명뿐
    return max(1, int(per_user * member_count))


# 🏅 칭호 (#28 개편): 이름, 분류, 난이도(basic/easy/mid/hard), 조건 설명, 진행도 계산
#   cur(ctx)는 지금 값, goal은 목표. lower=True면 '이하'가 조건입니다.
#   stats.* 기록은 이번 개편 배포 이후부터 셉니다.
BASIC_TITLES = ["초보 투자자", "눈팅족", "주린이"]
_st = lambda k: (lambda c: c["stats"].get(k, 0))
TITLE_DEFS = [
    *({"name": n, "cat": "기본", "tier": "basic", "desc": "처음부터 가진 칭호", "cur": (lambda c: 1), "goal": 1} for n in BASIC_TITLES),
    {"name": "칭찬 요정",     "cat": "평가", "tier": "easy", "desc": "호평 20회",                 "cur": _st("goodGiven"), "goal": 20},
    {"name": "평화주의자",    "cat": "평가", "tier": "hard", "desc": "호평 60회",                 "cur": _st("goodGiven"), "goal": 60},
    {"name": "팩트 폭격기",   "cat": "평가", "tier": "easy", "desc": "악평 20회",                 "cur": _st("badGiven"), "goal": 20},
    {"name": "냉혹한 심판관", "cat": "평가", "tier": "hard", "desc": "악평 60회",                 "cur": _st("badGiven"), "goal": 60},
    {"name": "프로 평가러",   "cat": "평가", "tier": "hard", "desc": "평가 합계 100회",           "cur": lambda c: c["stats"].get("goodGiven", 0) + c["stats"].get("badGiven", 0), "goal": 100},
    {"name": "회색분자",      "cat": "평가", "tier": "mid",  "desc": "호평·악평 각각 30회 이상",  "cur": lambda c: min(c["stats"].get("goodGiven", 0), c["stats"].get("badGiven", 0)), "goal": 30},
    {"name": "스파이",        "cat": "평가", "tier": "mid",  "desc": "익명 평가 10회 사용",       "cur": _st("anonUsed"), "goal": 10},
    {"name": "워렌 버핏",     "cat": "주가", "tier": "mid",  "desc": "주가 50,000p 달성",         "cur": lambda c: c["price"], "goal": 50000},
    {"name": "만수르",        "cat": "주가", "tier": "hard", "desc": "주가 100,000p 달성",        "cur": lambda c: c["price"], "goal": 100000},
    {"name": "지하암반수",    "cat": "주가", "tier": "mid",  "desc": "주가 5,000p 이하",          "cur": lambda c: c["price"], "goal": 5000, "lower": True},
    {"name": "휴지조각",      "cat": "주가", "tier": "hard", "desc": "주가 1,000p 이하",          "cur": lambda c: c["price"], "goal": 1000, "lower": True},
    {"name": "롤러코스터",    "cat": "주가", "tier": "hard", "desc": "최고 주가 50,000p를 찍은 뒤 20,000p 이하로",
                              "cur": lambda c: 1 if c["maxPrice"] >= 50000 and c["price"] <= 20000 else 0, "goal": 1},
    {"name": "절대 방어",     "cat": "방어", "tier": "mid",  "desc": "방패로 악평 7회 막기",      "cur": _st("shieldBlocks"), "goal": 7},
    {"name": "법정 단골",     "cat": "방어", "tier": "mid",  "desc": "방어 재판 누적 5회",        "cur": _st("defenseTotal"), "goal": 5},
    {"name": "도마 위의 생선", "cat": "방어", "tier": "mid", "desc": "대기 중인 악평 4개를 한꺼번에", "cur": lambda c: c["pending"], "goal": 4},
    {"name": "트렌드 세터",   "cat": "방어", "tier": "mid",  "desc": "테마 3개 보유",             "cur": lambda c: c["themes"], "goal": 3},
    {"name": "성실 개미",     "cat": "클럽", "tier": "easy", "desc": "한 클럽에서 7일 개근",      "cur": _st("perfectWeeks"), "goal": 1},
    {"name": "마당발",        "cat": "클럽", "tier": "easy", "desc": "클럽 5곳 가입",             "cur": lambda c: c["clubs"], "goal": 5},
    {"name": "클럽 에이스",   "cat": "클럽", "tier": "mid",  "desc": "주간 미션 기여 1등 3회",    "cur": _st("missionMvp"), "goal": 3},
    {"name": "우승 클럽",     "cat": "클럽", "tier": "hard", "desc": "클럽 랭킹 1위 클럽의 멤버", "cur": lambda c: 1 if c["champion"] else 0, "goal": 1},
    {"name": "저축왕",        "cat": "클럽", "tier": "mid",  "desc": "클럽 적금 누적 10,000p",    "cur": _st("savingsTotal"), "goal": 10000},
    {"name": "타짜",          "cat": "놀이", "tier": "mid",  "desc": "홀짝 100판",                "cur": _st("gamblePlays"), "goal": 100},
    {"name": "확성기 중독",   "cat": "놀이", "tier": "mid",  "desc": "클럽 확성기 10회 사용",     "cur": _st("megaphoneUsed"), "goal": 10},
    {"name": "벌칙 수집가",   "cat": "놀이", "tier": "mid",  "desc": "사다리·제비뽑기 벌칙 10번 당첨", "cur": _st("penaltyHits"), "goal": 10},
    {"name": "통 큰 친구",    "cat": "놀이", "tier": "mid",  "desc": "N빵에서 가장 많이 낸 사람 5회", "cur": _st("splitTop"), "goal": 5},
]
TITLE_NAMES = {t["name"] for t in TITLE_DEFS}


def add_stat(emails, key: str, n: int = 1):
    """칭호용 누적 기록(profile.stats.<key>)을 올립니다."""
    emails = [emails] if isinstance(emails, str) else list(emails)
    if not (emails and n): return
    # 옛 계정은 stats가 null일 수 있어요 → 빈 칸으로 고친 뒤 올림
    db["users"].update_many({"_id": {"$in": emails}, "profile.stats": {"$exists": True, "$not": {"$type": "object"}}}, {"$set": {"profile.stats": {}}})
    db["users"].update_many({"_id": {"$in": emails}}, {"$inc": {f"profile.stats.{key}": n}})


def title_met(t: dict, cur) -> bool:
    return cur <= t["goal"] if t.get("lower") else cur >= t["goal"]


def evaluate_titles(email: str, profile: dict, club_count: int, champion: bool) -> list:
    """칭호를 새로 주고, 도감에서 없앤 칭호는 회수합니다. 화면용 칭호 도감(진행도 포함)을 돌려줍니다."""
    ctx = {"stats": profile.get("stats", {}) or {}, "price": profile.get("price", 20000), "maxPrice": profile.get("maxPrice", 20000),
           "pending": len(profile.get("pending_evals", []) or []), "themes": len(profile.get("ownedThemes", []) or []),
           "clubs": club_count, "champion": champion}
    owned = profile.get("titles") or list(BASIC_TITLES)
    kept = [t for t in owned if t in TITLE_NAMES]
    catalog, new_titles = [], []
    for t in TITLE_DEFS:
        cur = t["cur"](ctx)
        have = t["name"] in kept
        if not have and title_met(t, cur):
            new_titles.append(t["name"]); have = True
        catalog.append({"name": t["name"], "cat": t["cat"], "tier": t["tier"], "desc": t["desc"],
                        "owned": have, "cur": cur, "goal": t["goal"], "lower": bool(t.get("lower"))})
    titles = kept + new_titles
    if titles != profile.get("titles"):
        update = {"$set": {"profile.titles": titles}}
        if profile.get("equippedTitle") and profile["equippedTitle"] not in titles:
            update["$set"]["profile.equippedTitle"] = ""
            profile["equippedTitle"] = ""
        earned = [n for n in new_titles if n not in BASIC_TITLES]   # 기본 칭호는 알림 없이 조용히 줍니다
        if earned:
            update["$push"] = {"noti": {"$each": [f"🏅 [업적 달성] 새로운 칭호 '{n}'을(를) 획득했습니다! 프로필에서 장착해보세요." for n in earned], "$position": 0, "$slice": 15}}
        db["users"].update_one({"_id": email}, update)
        profile["titles"] = titles
    return catalog


def club_day_key(kst_now: datetime) -> str:
    """클럽 출석의 '하루'는 아침 8시에 바뀝니다. (미션 주간과 같은 기준)"""
    return (kst_now - timedelta(hours=8)).strftime("%Y-%m-%d")


def pick_next_mission(prev_type=None) -> dict:
    """지난주 미션(prev_type)을 뺀 나머지 중에서 무작위로 하나 고릅니다."""
    pool = [m for m in MISSIONS_POOL if m.get("enabled", True)]
    candidates = [m for m in pool if m["type"] != prev_type] or pool
    return random.choice(candidates)

class EvalData(BaseModel):
    evaluator_email: str
    target_email: str
    eval_type: str
    intensity: int
    reason: str = Field("", max_length=500)
    is_anonymous: bool = False
    room_code: str = ""  # 어느 클럽 화면에서 평가했는지 (미션은 이 클럽에만 집계)

class UserData(BaseModel):
    profile: dict
    noti: list

class RoomData(BaseModel):
    email: str
    room_name: str = Field("", max_length=30)
    room_code: str = ""

class AgendaData(BaseModel):
    room_code: str
    creator_email: str
    target_email: str
    agenda_type: str
    reason: str = Field(..., max_length=1000) 

class VoteData(BaseModel):
    room_code: str
    agenda_id: str
    voter_email: str
    vote_type: str

class RewardData(BaseModel):
    email: str
    reward_type: str

class RespondEvalData(BaseModel):
    email: str
    eval_id: str
    action: str
    rebuttal: str = Field("", max_length=300)  # 이의제기할 때 적는 반론

class EventAddData(BaseModel):
    room_code: str
    start_date: str
    end_date: str
    title: str = Field(..., max_length=50) 
    creator_name: str
    creator_email: str

class EventDeleteData(BaseModel):
    room_code: str
    event_id: str
    deleter_email: str

class GambleData(BaseModel):
    room_code: str
    email: str
    guess: str

class PushSubscriptionData(BaseModel):
    endpoint: str
    expirationTime: str | None = None
    keys: dict

api_cooldowns = { "chat": {}, "evaluate": {}, "agenda": {}, "join": {}, "gamble": {}, "minigame": {}, "draw": {} }

def is_spamming(email: str, action_type: str, cooldown_seconds: int) -> bool:
    now = datetime.utcnow()
    if len(api_cooldowns[action_type]) > 500:
        expired_keys = [k for k, v in api_cooldowns[action_type].items() if (now - v).total_seconds() >= cooldown_seconds]
        for k in expired_keys:
            del api_cooldowns[action_type][k]
    last_time = api_cooldowns[action_type].get(email)
    if last_time and (now - last_time).total_seconds() < cooldown_seconds: 
        return True 
    api_cooldowns[action_type][email] = now
    return False

def verify_google_token(auth_header: str):
    """구글 서버 통신 없이 로컬에서 JWT 서명을 고속 검증하는 함수"""
    if not auth_header or not auth_header.startswith("Bearer "): 
        return None
        
    token = auth_header.split(" ")[1]
    
    try:
        # 프론트엔드 코드(app.js)에 있는 본인의 Google Client ID
        CLIENT_ID = "837250448431-hrlfbnof2bf4acofs03e28t3qdpkun5g.apps.googleusercontent.com"
        
        # 구글 서버로 네트워크 요청을 보내는 대신, 캐싱된 공개키로 즉시 서명 검증
        idinfo = id_token.verify_oauth2_token(
            token, 
            google_requests.Request(), 
            CLIENT_ID
        )
        
        # 🔒 구글이 소유를 확인한 이메일만 인정 (남의 이메일로 만든 미인증 구글 계정 차단)
        if not idinfo.get("email") or not idinfo.get("email_verified"):
            return None
        return idinfo.get("email").strip().lower()
        
    except ValueError:
        # 토큰 만료 또는 서명 위조 시 차단
        return None
    except Exception as e:
        print(f"Token Verification Error: {e}")
        return None

def parse_time_safe(time_str):
    if not time_str: return None
    try:
        clean_str = time_str.replace("Z", "+00:00")
        return datetime.fromisoformat(clean_str)
    except Exception:
        return None

MAX_ROOM_MESSAGES = 300  # 방마다 최근 채팅 300개만 보관
CHAT_SEND_LIMIT = 100    # 화면에는 최근 100개만 보냄

# 🔒 [보안 헬퍼] 사용자가 보낸 값이 화면에 그대로 찍혀도 안전한지 검사합니다.
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
NICKNAME_RE = re.compile(r"^[a-zA-Z0-9가-힣]{2,8}$")
SAFE_URL_RE = re.compile(r"^https://[^\s\"'<>`]+$")

def is_valid_hex_color(color) -> bool:
    return isinstance(color, str) and bool(HEX_COLOR_RE.match(color))

def is_valid_nickname(name) -> bool:
    return isinstance(name, str) and bool(NICKNAME_RE.match(name))

def is_safe_image_url(url) -> bool:
    return isinstance(url, str) and len(url) <= 500 and bool(SAFE_URL_RE.match(url))

# 🔒 다른 사람(클럽원·전국 랭킹)에게 보여줘도 되는 프로필 필드만 골라서 보냅니다. (허용 목록 방식)
#    새 필드를 만들면 여기에 넣지 않는 한 자동으로 숨겨져요. (예: 클럽 코드가 들어가는 savingsDaily)
PUBLIC_PROFILE_FIELDS = {
    "name", "profileImage", "profileTheme", "nameColor", "equippedTitle", "emoji",
    "status", "price", "basePrice", "maxPrice", "priceHistory", "timeHistory", "dayOpenPrice", "dayOpenDate",
}

def public_profile(prof: dict) -> dict:
    return {k: v for k, v in (prof or {}).items() if k in PUBLIC_PROFILE_FIELDS}

def agenda_for_client(a: dict) -> dict:
    """안건을 화면에 보낼 때 공격자 이메일이 든 악평 원본(associated_eval)은 빼고 보냅니다. (익명 공격자 노출 방지)"""
    return {k: v for k, v in a.items() if k not in ("associated_eval", "deposit")}

# 📬 알림·주가 기록 공통 도우미: 프로필을 통째로 덮어쓰지 않고 필요한 칸만 바꿔서,
#    같은 순간 다른 요청이 바꾼 값이 사라지지 않게 합니다.
NOTI_LIMIT = 15             # 알림은 최근 15개만 보관
PRICE_HISTORY_LIMIT = 200   # 주가 그래프 점은 최근 200개만 보관
REVIVAL_PRICE = 10000       # 재상장하면 10,000p에서 새로 시작
REVIVAL_AUTO_DAYS = 7       # 상장폐지 7일 뒤 시스템이 재상장 투표를 자동으로 열어요

def count_unread_noti(noti: list, seen: list) -> int:
    """안 읽은 알림 수: 새 알림은 맨 앞에 붙으니, 앞에서 몇 개를 빼야 '읽었던 목록'과 이어지는지 셉니다.
    (같은 문장의 알림이 여러 번 와도 순서째로 맞춰 보니까 정확해요)"""
    for n in range(len(noti) + 1):
        rest = noti[n:]
        if rest == seen[:len(rest)]:
            return n
    return len(noti)

def noti_each(*msgs) -> dict:
    """알림을 맨 앞에 넣고 최근 NOTI_LIMIT개만 남기는 $push 값"""
    return {"$each": list(msgs), "$position": 0, "$slice": NOTI_LIMIT}

def push_noti(email: str, *msgs):
    db["users"].update_one({"_id": email}, {"$push": {"noti": noti_each(*msgs)}})

# 📊 그날 00시(한국 시간) 주가: 하루의 첫 주가 변동이 일어나기 전에 모두의 지금 주가를 저장해요.
#    주가는 요청 처리나 스케줄러에서만 바뀌니까, 둘 다 시작할 때 ensure_day_open()을 먼저 부릅니다.
_day_open_done = {"date": None}
def kst_date_today() -> str:
    return (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d")

def snapshot_day_open(match=None):
    """오늘 날짜로 저장된 00시 주가가 없는 유저만 지금 주가를 저장해요. (이미 저장했으면 그대로)"""
    today = kst_date_today()
    db["users"].update_many({**(match or {}), "profile.price": {"$exists": True}, "profile.dayOpenDate": {"$ne": today}},
                            [{"$set": {"profile.dayOpenPrice": "$profile.price", "profile.dayOpenDate": today}}])

def ensure_day_open():
    today = kst_date_today()
    if _day_open_done["date"] == today: return
    snapshot_day_open()
    _day_open_done["date"] = today

def record_price(email: str, price, time_str: str):
    """주가 그래프에 점 하나를 추가합니다."""
    # 옛 계정은 그래프 칸이 배열이 아닌 값(null 등)으로 남아 있을 수 있어요 → 빈 배열로 고친 뒤 추가
    broken = {"$exists": True, "$not": {"$type": "array"}}
    db["users"].update_one({"_id": email, "$or": [{"profile.priceHistory": broken}, {"profile.timeHistory": broken}]},
                           {"$set": {"profile.priceHistory": [], "profile.timeHistory": []}})
    db["users"].update_one({"_id": email}, {"$push": {
        "profile.priceHistory": {"$each": [price], "$slice": -PRICE_HISTORY_LIMIT},
        "profile.timeHistory": {"$each": [time_str], "$slice": -PRICE_HISTORY_LIMIT},
    }})

def change_price(email: str, delta, time_str: str, noti=None):
    """주가를 delta만큼 원자적으로 바꾸고 그래프에 기록합니다. 바뀐 주가를 돌려줘요(유저가 없으면 None)."""
    update = {"$inc": {"profile.price": delta}}
    if noti: update["$push"] = {"noti": noti_each(*noti)}
    u = db["users"].find_one_and_update({"_id": email}, update, projection={"profile.price": 1}, return_document=ReturnDocument.AFTER)
    if not u: return None
    price = u["profile"]["price"]
    record_price(email, price, time_str)
    return price

NARACK_RATIO = 0.3   # 최고가의 30% 이하면 나락
NARACK_DAYS = 30     # 나락 30일이 지나면 상장폐지 투표

def sync_price_state(match: dict = None, cause: dict = None):
    """어디서 주가가 바뀌었든(악평·상점·도박·출석…) 최고·최저 주가와 나락 상태를 지금 주가에 맞춥니다.
    스케줄러가 10분마다 모든 유저에게, /api/data가 접속한 유저에게 바로 실행해요.
    cause: 방금 주가를 내린 원인 {"name": 표시 이름, "email": 악평자 이메일, "rooms": 악평자와 같이 있던 클럽}.
    나락에 '처음' 빠지는 순간의 원인만 마지막 타격자로 기록하고, 나락인 동안은 바꾸지 않아요."""
    match = dict(match or {})
    has_price = {**match, "profile.price": {"$type": "number"}}
    # 역대 최고가(기본 20,000p)·최저가 (최저가는 그래프 기록까지 포함)
    db["users"].update_many(has_price, [{"$set": {
        "profile.maxPrice": {"$max": [{"$ifNull": ["$profile.maxPrice", 20000]}, "$profile.price"]},
        "profile.minPrice": {"$min": [{"$ifNull": ["$profile.minPrice", "$profile.price"]}, "$profile.price",
                                      {"$min": {"$ifNull": ["$profile.priceHistory", []]}}]},
    }}])
    line = {"$multiply": [{"$ifNull": ["$profile.maxPrice", 20000]}, NARACK_RATIO]}
    alive = {**has_price, "profile.status": {"$ne": "delisted"}}
    # 나락 진입: 최고가의 30% 이하인데 아직 표시가 없으면
    for u in db["users"].find({**alive, "profile.narackStartTime": {"$in": [None, ""]}, "$expr": {"$lte": ["$profile.price", line]}}, {"_id": 1}):
        c = cause or {"name": "기타"}  # 원인을 모르는 경우 (10분 검사에서 발견)
        r = db["users"].update_one({"_id": u["_id"], "profile.narackStartTime": {"$in": [None, ""]}},
                                   {"$set": {"profile.narackStartTime": datetime.utcnow().isoformat(),
                                             "profile.narackLastHitName": c.get("name") or "알 수 없음",
                                             "profile.narackLastHitEmail": c.get("email"),
                                             "profile.narackHitRooms": c.get("rooms") or []}})
        if r.modified_count:
            push_noti(u["_id"], f"📉 [나락] 주가가 최고가의 30% 이하로 떨어졌어요. {NARACK_DAYS}일 안에 회복하지 못하면 상장폐지 투표가 열려요!")
    # 나락 탈출: 어떤 방법으로든 30%를 넘기면
    for u in db["users"].find({**has_price, "profile.narackStartTime": {"$nin": [None, ""]}, "$expr": {"$gt": ["$profile.price", line]}}, {"_id": 1}):
        r = db["users"].update_one({"_id": u["_id"], "profile.narackStartTime": {"$nin": [None, ""]}, "$expr": {"$gt": ["$profile.price", line]}},
                                   {"$set": {"profile.narackStartTime": None, "profile.narackLastHitName": None,
                                             "profile.narackLastHitEmail": None, "profile.narackHitRooms": []}})
        if r.modified_count:
            push_noti(u["_id"], "📈 [나락 탈출] 주가가 최고가의 30% 위로 회복했어요!")

def joined_at(room: dict, email: str) -> str:
    """이 클럽에 가입한 시각 (기록이 없는 옛 가입은 가장 오래된 것으로 봐요)"""
    times = [j.get("at", "") for j in room.get("join_log", []) if j.get("email") == email]
    return max(times) if times else ""

def pick_delist_room(email: str, hit_rooms: list):
    """상장폐지 투표를 열 클럽 하나를 고릅니다.
    1) 사람이 가장 많은 클럽  2) 여러 개면 그중 나락에 빠뜨린 악평자가 (그때) 있던 클럽 (지금 나갔어도)
    3) 그래도 여러 개거나 없으면 가장 최근에 가입한 클럽"""
    rooms = list(db["rooms"].find({"members": email}, {"members": 1, "join_log": 1}))
    if not rooms: return None
    most = max(len(r.get("members", [])) for r in rooms)
    cands = [r for r in rooms if len(r.get("members", [])) == most]
    hit = [r for r in cands if r["_id"] in hit_rooms]
    pool = hit or cands
    return max(pool, key=lambda r: joined_at(r, email))["_id"]

def open_due_delist_votes(now: datetime):
    """나락 30일이 지난 사람은 접속하지 않아도, 클럽 한 곳에 상장폐지 투표를 자동으로 엽니다."""
    cut = (now - timedelta(days=NARACK_DAYS)).isoformat()
    for u in db["users"].find({"profile.status": {"$ne": "delisted"}, "profile.narackStartTime": {"$nin": [None, ""], "$lt": cut}},
                              {"profile.name": 1, "profile.narackStartTime": 1, "profile.narackLastHitName": 1, "profile.narackHitRooms": 1}):
        prof = u.get("profile") or {}
        room_code = pick_delist_room(u["_id"], prof.get("narackHitRooms") or [])
        if not room_code: continue  # 클럽이 없으면 투표를 열 곳이 없어요 (클럽에 들어가면 다음 검사 때 열려요)
        # 나락 시작 시각을 '지금'으로 바꾼 요청만 엽니다 (두 번 열리지 않게, 부결되면 다시 30일)
        claim = db["users"].update_one({"_id": u["_id"], "profile.narackStartTime": prof["narackStartTime"]},
                                       {"$set": {"profile.narackStartTime": now.isoformat()}})
        if claim.modified_count == 0: continue
        name = prof.get("name", "알 수 없음")
        # 🔒 타격자는 이메일이 아니라 이름으로 (익명이면 '익명(???)'). 같은 클럽에 있는지는 상관없어요
        hitter = prof.get("narackLastHitName") or "없음"
        reason = f"[시스템 자동 상정] {name}님이 최고가의 30% 이하 '나락' 상태에서 {NARACK_DAYS}일 동안 회복하지 못했어요. (마지막 타격자: {hitter})"
        if open_agenda_once(room_code, "delist", u["_id"], name, "system", reason):
            room_name = (db["rooms"].find_one({"_id": room_code}, {"name": 1}) or {}).get("name", "")
            push_noti(u["_id"], f"🚨 [상장폐지 투표] 나락 {NARACK_DAYS}일이 지나 '{room_name}' 클럽에서 상장폐지 투표가 열렸어요!")
            send_push_notification(u["_id"], "🚨 상장폐지 투표 시작", "나락 상태가 30일 동안 이어져 상장폐지 투표가 열렸어요.")


def eval_amount(price, pct) -> int:
    """평가로 오르내리는 양: 그때의 주가 × %, 소수점 첫째 자리에서 반올림 (주가가 0 이하면 0)"""
    return int(math.floor(max(price or 0, 0) * pct / 100 + 0.5))

def bad_pct(ev) -> float:
    """악평이 실제로 깎는 %. 보낸 날이 🐻 베어 마켓이면 1.5배로 저장돼 있어요 (옛 악평은 강도 그대로)."""
    return ev.get("pct") or ev.get("intensity", 0)

def pct_str(pct) -> str:
    return f"{pct:g}"  # 3 → "3", 4.5 → "4.5"

def apply_bad_eval(email: str, ev: dict, time_str: str, noti_msg: str):
    """확정된 악평을 주가에 반영합니다. (대기열에서 먼저 꺼낸 요청만 호출)
    반영하는 순간의 주가 기준으로 깎아요. 그래서 주가가 0 밑으로 내려가지 않아요."""
    price = ((db["users"].find_one({"_id": email}, {"profile.price": 1}) or {}).get("profile") or {}).get("price", 0)
    amount = eval_amount(price, bad_pct(ev))
    change_price(email, -amount, time_str, noti=[f"{noti_msg} (-{amount:,}p)"])
    # 이 악평으로 처음 나락에 빠졌다면 악평한 사람이 '마지막 타격자' (그 뒤 악평으로는 안 바뀜)
    hitter = ev.get("evaluator_email")
    rooms = [r["_id"] for r in db["rooms"].find({"members": {"$all": [email, hitter]}}, {"_id": 1})] if hitter else []
    if ev.get("room_code") and ev["room_code"] not in rooms: rooms.append(ev["room_code"])
    sync_price_state({"_id": email}, cause={"name": ev.get("evaluator_name"), "email": hitter, "rooms": rooms})

def hide_anonymous_evaluators(prof: dict) -> dict:
    """내 악평 대기열·나락 기록에서 공격자 이메일을 지운 사본을 돌려줍니다. (화면은 이름만 씀)"""
    safe = {k: v for k, v in prof.items() if k != "narackLastHitEmail"}
    safe["pending_evals"] = [
        {k: v for k, v in e.items() if k != "evaluator_email"} if e.get("evaluator_name") == "익명(???)" else e
        for e in prof.get("pending_evals", [])
    ]
    return safe

def apply_defense_loss(agenda: dict, time_str: str):
    """방어 재판 패소: 피고에게 악평을 반영하고, 공격자에게 위자료 1,000p 지급"""
    ev = agenda["associated_eval"]
    apply_bad_eval(agenda["target_email"], ev, time_str, f"⚖️ [재판 패소] 악평 정당화 판결 확정 (-{pct_str(bad_pct(ev))}% 적용): {ev['reason']}")
    evaluator_email = ev.get("evaluator_email")
    if evaluator_email and evaluator_email != "anonymous@system.com":
        change_price(evaluator_email, 1000, time_str,
                     noti=[f"💸 [위자료 입금] {agenda['target_name']}님이 제기한 방어 재판에서 승소하여 위자료 1,000p를 받았습니다!"])

def close_agenda(room_code: str, agenda_id: str, new_status: str) -> bool:
    """진행 중(active)인 안건을 종료 상태로 딱 한 번만 바꿉니다. 바꾼 요청만 판결을 집행해요."""
    res = db["rooms"].update_one(
        {"_id": room_code, "agendas": {"$elemMatch": {"id": agenda_id, "status": "active"}}},
        {"$set": {"agendas.$.status": new_status}})
    return res.modified_count == 1

def execute_verdict(room_code: str, a: dict, time_str: str, auto: bool = False) -> str:
    """가결된 안건의 판결을 집행하고 결과 문구를 돌려줍니다. (auto: 24시간 무응답 자동 가결)"""
    t_email, t_name = a["target_email"], a.get("target_name", "")
    if a["type"] == "kick":
        db["rooms"].update_one({"_id": room_code}, {"$pull": {"members": t_email}})
        push_noti(t_email, f"🚪 [클럽 퇴장] {'24시간 무응답으로' if auto else '다수결에 의해'} 클럽에서 내보내졌습니다.")
        creator = a.get("creator_email")
        if creator and creator != "system":
            push_noti(creator, f"🚪 [내보내기 가결] {t_name}님을 내보내는 안건이 통과되었습니다.")
        return f"과반수 찬성으로 {t_name}님이 클럽에서 나갔습니다."
    if a["type"] == "delist":
        res = db["users"].update_one({"_id": t_email, "profile.status": {"$ne": "delisted"}}, {
            "$set": {"profile.status": "delisted", "profile.price": 0,
                     "profile.delistedAt": datetime.utcnow().isoformat(), "profile.revivalAutoOpened": False,
                     "profile.narackStartTime": None, "profile.narackLastHitEmail": None, "profile.narackLastHitName": None},
            "$push": {"noti": noti_each(f"💀 [상장폐지] {'24시간 무응답으로 ' if auto else ''}상장폐지 재판이 가결되었습니다.")}})
        if res.modified_count == 0: return f"{t_name}님은 이미 상장폐지된 상태입니다."
        record_price(t_email, 0, time_str)
        close_other_agendas("delist", t_email)
        send_push_notification(t_email, "💀 상장폐지 확정", "재판에서 패소하여 상장폐지 되었습니다.")
        return f"{t_name}님이 최종 상장폐지되었습니다."
    if a["type"] == "revival":
        # 아직 상장폐지 상태일 때만 되살려요 (다른 클럽 투표로 이미 재상장됐으면 아무것도 안 함)
        res = db["users"].update_one({"_id": t_email, "profile.status": "delisted"}, {
            "$set": {"profile.status": "active", "profile.price": REVIVAL_PRICE, "profile.maxPrice": REVIVAL_PRICE},
            "$unset": {"profile.delistedAt": "", "profile.revivalAutoOpened": ""},
            "$push": {"noti": noti_each(f"🌱 [재상장] {'24시간 무응답으로 ' if auto else ''}재상장 투표가 가결되어 {REVIVAL_PRICE:,}p로 다시 시작합니다!")}})
        if res.modified_count == 0: return f"{t_name}님은 이미 재상장된 상태입니다."
        record_price(t_email, REVIVAL_PRICE, time_str)
        close_other_agendas("revival", t_email)  # 다른 클럽의 같은 투표는 함께 마감
        send_push_notification(t_email, "🌱 재상장 성공", f"재상장 투표가 가결되어 {REVIVAL_PRICE:,}p로 다시 시작합니다!")
        return f"{t_name}님이 기적적으로 회생(재상장) 되었습니다!"
    if a["type"] == "defense":
        apply_defense_loss(a, time_str)
        if auto: send_push_notification(t_email, "⚖️ 방어 재판 종료", "24시간 동안 결론이 나지 않아 악평이 반영되었습니다.")
        return f"[재판 패소] 배심원단이 악평을 정당하다고 판결했습니다! {t_name}님의 주가가 하락합니다."
    return "안건이 가결되었습니다."

def open_agenda_once(room_code: str, agenda_type: str, target_email: str, target_name: str, creator_email: str, reason: str) -> bool:
    """투표를 엽니다. 같은 사람에게 같은 종류의 투표가 이미 진행 중이면 열지 않아요."""
    agenda = {
        "id": str(uuid.uuid4()), "creator_email": creator_email, "target_email": target_email, "target_name": target_name,
        "type": agenda_type, "reason": reason,
        "agreeVotes": 0, "disagreeVotes": 0, "votedUsers": [], "status": "active",
        "created_at": datetime.utcnow().isoformat()
    }
    res = db["rooms"].update_one(
        {"_id": room_code, "agendas": {"$not": {"$elemMatch": {"type": agenda_type, "target_email": target_email, "status": "active"}}}},
        {"$push": {"agendas": agenda}})
    return res.modified_count == 1

def open_revival_agenda(room_code: str, target_email: str, target_name: str, creator_email: str, reason: str) -> bool:
    return open_agenda_once(room_code, "revival", target_email, target_name, creator_email, reason)

def close_other_agendas(agenda_type: str, target_email: str):
    """다른 클럽에서 진행 중인 같은 사람·같은 종류의 투표를 함께 마감해요."""
    db["rooms"].update_many(
        {"agendas": {"$elemMatch": {"type": agenda_type, "target_email": target_email, "status": "active"}}},
        {"$set": {"agendas.$[a].status": "resolved"}},
        array_filters=[{"a.type": agenda_type, "a.target_email": target_email, "a.status": "active"}])

def open_due_revivals(now: datetime) -> None:
    """상장폐지 7일이 지난 사람마다, 속한 클럽에 재상장 투표를 한 번씩 자동으로 엽니다."""
    # 이 기능 전에 상장폐지된 사람은 폐지 시각 기록이 없으니, 지금부터 7일을 셉니다
    db["users"].update_many({"profile.status": "delisted", "profile.delistedAt": {"$exists": False}},
                            {"$set": {"profile.delistedAt": now.isoformat(), "profile.revivalAutoOpened": False}})
    cut = (now - timedelta(days=REVIVAL_AUTO_DAYS)).isoformat()
    for user in db["users"].find({"profile.status": "delisted", "profile.delistedAt": {"$lt": cut}, "profile.revivalAutoOpened": {"$ne": True}},
                                 {"profile.name": 1}):
        # 표시를 먼저 바꾼 경우에만 엽니다 (두 번 열리지 않게)
        claim = db["users"].update_one({"_id": user["_id"], "profile.revivalAutoOpened": {"$ne": True}},
                                       {"$set": {"profile.revivalAutoOpened": True}})
        if claim.modified_count == 0: continue
        name = (user.get("profile") or {}).get("name", "알 수 없음")
        reason = f"[시스템 자동 상정] {name}님이 상장폐지된 지 {REVIVAL_AUTO_DAYS}일이 지났습니다. 다시 기회를 줄까요?"
        opened = False
        for room in db["rooms"].find({"members": user["_id"]}, {"_id": 1}):
            opened = open_revival_agenda(room["_id"], user["_id"], name, "system", reason) or opened
        if opened:
            push_noti(user["_id"], f"🌱 [재상장 투표] 상장폐지 {REVIVAL_AUTO_DAYS}일이 지나 클럽에서 재상장 투표가 열렸습니다!")
            send_push_notification(user["_id"], "🌱 재상장 투표 시작", "클럽 친구들이 재상장 여부를 투표하고 있어요!")

def execute_rejection(a: dict, time_str: str) -> str:
    """부결된 안건의 뒷처리를 하고 결과 문구를 돌려줍니다."""
    if a["type"] == "kick":
        push_noti(a["target_email"], "🚪 [내보내기 부결] 나를 내보내려던 투표가 부결되었습니다.")
        return "반대표가 많아 내보내기 안건이 기각되었습니다."
    if a["type"] == "delist":
        push_noti(a["target_email"], f"🙏 [상장폐지 부결] 상장폐지 투표가 부결됐어요. 나락에서 회복하지 못하면 {NARACK_DAYS}일 뒤 다시 열려요.")
        return f"{a.get('target_name', '')}님의 상장폐지가 부결되었습니다."
    if a["type"] == "revival":
        push_noti(a["target_email"], "🥀 [재상장 부결] 재상장 투표가 부결되었습니다. 클럽 친구가 다시 발의할 수 있어요.")
        return f"반대표가 많아 {a.get('target_name', '')}님의 재상장이 부결되었습니다."
    if a["type"] == "defense":
        change_price(a["target_email"], 1100, time_str,
                     noti=["🎉 [재판 승소] 방어에 성공하여 소송 비용 환급 및 승소 위자료를 포함해 총 1,100p를 지급받았습니다!"])
        return f"[재판 승소] 배심원단이 기각하여 {a.get('target_name', '')}님이 방어에 성공했습니다! 악평은 무효 소멸됩니다."
    return "반대표가 많아 안건이 최종 기각되었습니다."

# 🔥 [미션 헬퍼 함수] 유저가 미션 행동을 하면 '그 행동을 한 클럽'의 미션 점수만 올려줍니다.
def _change_mission(room_code: str, mission_type: str, change) -> int:
    """미션을 읽어 change(미션)로 고친 뒤, 그사이 아무도 안 고쳤을 때만 저장합니다(실패하면 재시도).
    change는 실제로 반영한 양을 돌려주고, 0이면 저장하지 않습니다."""
    # (동시에 여러 명이 행동해도 점수가 사라지지 않도록, 매번 누군가 한 명은 성공하므로 넉넉하게 재시도)
    for _ in range(50):
        fresh = db["rooms"].find_one({"_id": room_code}, {"current_mission": 1})
        mission = (fresh or {}).get("current_mission")
        if not mission or mission.get("type") != mission_type: return 0
        old_rev = mission.get("rev")
        counted = change(mission)
        if not counted: return 0
        mission["rev"] = (old_rev or 0) + 1
        result = db["rooms"].update_one(
            {"_id": room_code, "current_mission.type": mission_type, "current_mission.rev": old_rev},
            {"$set": {"current_mission": mission}}
        )
        if result.modified_count == 1: return counted
    return 0


def _add_score(mission: dict, user_email: str, amount) -> int:
    """목표까지 남은 만큼만 더합니다. (목표를 넘친 부분은 버려서, 기여 합계가 항상 목표와 같게)"""
    remaining = mission["target_score"] - mission["total_score"]
    counted = min(amount, remaining)
    if counted <= 0: return 0
    mission["total_score"] += counted
    mission.setdefault("contributions", {})
    mission["contributions"][user_email] = mission["contributions"].get(user_email, 0) + counted
    if mission["total_score"] >= mission["target_score"]:
        mission["completed_at"] = datetime.utcnow().isoformat()
    return counted


def update_mission_progress(user_email: str, mission_type: str, amount: int = 1, room_code: str = None, unique_key: str = None) -> int:
    """room_code 클럽의 미션 점수를 올리고, 실제로 반영한 양을 돌려줍니다.
    unique_key를 주면 같은 사람이 같은 key로는 한 번만 셉니다. (예: 골고루 평가 = 평가한 친구, 미니게임 = 날짜)"""
    if not room_code: return 0

    def change(mission):
        if unique_key is not None:
            seen = mission.setdefault("seen", {}).setdefault(user_email, [])
            if unique_key in seen or mission["total_score"] >= mission["target_score"]: return 0
            seen.append(unique_key)
        return _add_score(mission, user_email, amount)
    return _change_mission(room_code, mission_type, change)


def record_all_attend_day(room_code: str, user_email: str, day: str, attended_count: int, member_count: int):
    """'전원 출석의 날' 미션: 내 출석일을 기여로 세고, 오늘 80% 이상 출석했으면 그 날을 1일로 셉니다."""
    required = max(1, -(-member_count * 8 // 10))  # 80% 올림 (2명→2명, 4명→4명, 5명→4명)

    def change(mission):
        if mission["total_score"] >= mission["target_score"]: return 0
        mission.setdefault("contributions", {})
        mission["contributions"][user_email] = mission["contributions"].get(user_email, 0) + 1
        counted_days = mission.setdefault("counted_days", [])
        if attended_count >= required and day not in counted_days:
            counted_days.append(day)
            mission["total_score"] += 1
            if mission["total_score"] >= mission["target_score"]:
                mission["completed_at"] = datetime.utcnow().isoformat()
        return 1
    _change_mission(room_code, "all_attend_days", change)


def club_week_score(mission: dict, member_count: int, ends_at: datetime) -> int:
    """클럽 랭킹용 주간 점수 = (달성 + 속도 보너스 + 참여 보너스) x 인원 배수"""
    target = max(1, mission.get("target_score", 1))
    total = mission.get("total_score", 0)
    success = total >= target
    base = 100 if success else min(49, int(total / target * 50))
    speed = 0
    if success and mission.get("completed_at"):
        days_left = (ends_at - datetime.fromisoformat(mission["completed_at"])).days
        speed = max(0, min(60, days_left * 10))
    contributors = sum(1 for c in mission.get("contributions", {}).values() if c > 0)
    participation = int(40 * min(1, contributors / max(1, member_count)))
    multiplier = min(2.2, 1 + 0.2 * max(0, member_count - 2))
    return round((base + speed + participation) * multiplier)


def settle_mission(room: dict, mission: dict, kst_now: datetime):
    """지난주 미션을 정산합니다: 성공하면 기여 비율대로 보상, 적금은 실패해도 원금 반환, 클럽 점수 누적."""
    room_id = room["_id"]
    conts = {e: c for e, c in mission.get("contributions", {}).items() if c > 0}
    total_contrib = sum(conts.values())
    success = mission.get("total_score", 0) >= mission.get("target_score", 1)
    m_type, m_name = mission.get("type"), mission.get("name", "주간 미션")

    # 개근 판단용: 미션 주간의 7일 (week_start가 없는 옛 미션은 지난주 월요일 기준)
    week_start = mission.get("week_start") or (datetime.strptime(mission_week_monday(kst_now), "%Y-%m-%d") - timedelta(days=7)).strftime("%Y-%m-%d")
    week_days = [(datetime.strptime(week_start, "%Y-%m-%d") + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)]
    attendance = room.get("attendance", {})

    def pay(email, points, tickets, text):
        inc = {"profile.price": points}
        if tickets: inc.update({"profile.goodTickets": tickets, "profile.badTickets": tickets})
        db["users"].update_one({"_id": email}, {"$inc": inc, "$push": {"noti": noti_each(text)}})

    # 칭호 기록: 이 클럽에서 7일 개근한 사람, 미션 성공 시 기여 1등
    add_stat([e for e in room.get("members", []) if all(e in attendance.get(d, []) for d in week_days)], "perfectWeeks")
    if success and conts:
        add_stat([e for e, c in conts.items() if c == max(conts.values())], "missionMvp")

    if success and total_contrib > 0:
        for email, score in conts.items():
            ratio = score / total_contrib
            earned_p = int(mission.get("reward_points", 0) * ratio)
            earned_t = int(mission.get("reward_tickets", 0) * ratio)
            bonus_text = ""
            if m_type == "club_attendance" and all(email in attendance.get(d, []) for d in week_days):
                earned_p = int(earned_p * PERFECT_ATTENDANCE_BONUS)
                bonus_text = " 🏅개근 보너스 x1.5"
            ticket_text = f", 평가권 각 +{earned_t}장" if earned_t else ""
            pay(email, earned_p, earned_t, f"🎉 [미션 성공] '{m_name}' 기여도 {round(ratio*100)}%{bonus_text} (+{earned_p:,}p{ticket_text})")
        result_msg = "🎉 지난주 클럽 미션을 달성했습니다! 참여자들에게 기여도만큼 보상이 지급되었습니다."
    elif m_type == SAVINGS_MISSION and conts:
        for email, score in conts.items():
            pay(email, int(score), 0, f"🐷 [적금 만기] '{m_name}' 목표는 못 채웠지만 넣은 원금 {int(score):,}p를 돌려드렸어요.")
        result_msg = "💦 지난주 클럽 적금 목표를 채우지 못했어요. 넣은 원금은 모두 돌려드렸습니다."
    else:
        result_msg = "💦 아쉽게도 지난주 클럽 미션 목표 달성에 실패했습니다."

    # 클럽 랭킹 점수 (2명 이상 클럽만)
    member_count = len(room.get("members", []))
    update = {"$push": {"messages": {"$each": [{"sender_email": "system", "sender_name": "시스템", "message": result_msg, "is_megaphone": False, "timestamp": datetime.utcnow().isoformat()}], "$slice": -MAX_ROOM_MESSAGES}}}
    if member_count >= 2:
        ends_at = datetime.strptime(week_start, "%Y-%m-%d") + timedelta(days=7, hours=8) - timedelta(hours=9)  # 다음 월요일 08시(KST)를 UTC로
        score = club_week_score(mission, member_count, ends_at)
        update["$inc"] = {"club_score": score}
        update["$set"] = {"last_week_result": {"week": week_start, "name": m_name, "success": success, "score": score}}
        update["$push"]["messages"]["$each"][0]["message"] += f"\n🏆 클럽 랭킹 점수 +{score}점"
    # 2주 넘은 클럽 출석 기록은 지웁니다
    old_days = [d for d in attendance if d < week_start]
    if old_days: update["$unset"] = {f"attendance.{d}": "" for d in old_days}
    db["rooms"].update_one({"_id": room_id}, update)

@app.get("/api/data")
def get_user_data(authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: return {"status": "unauthenticated", "message": "인증 실패"}

    snapshot_day_open({"_id": email})  # 오늘 처음 가입한 사람도 00시 주가가 생기게
    sync_price_state({"_id": email})  # 최고·최저가와 나락 상태를 지금 주가에 맞춤
    user_data = db["users"].find_one({"_id": email})
    if not user_data: return {"isNewUser": True, "profile": {}, "noti": [], "my_rooms": [], "global_ranking": []}

    profile = user_data.get("profile", {})

    # 🔥 알림이 15개가 넘어가면 오래된 것부터 잘라냅니다 (알림 목록만 바꿔요)
    if len(user_data.get("noti", [])) > NOTI_LIMIT:
        db["users"].update_one({"_id": email}, {"$push": {"noti": {"$each": [], "$slice": NOTI_LIMIT}}})

    kst_now = datetime.utcnow() + timedelta(hours=9)
    days_since_monday = kst_now.weekday()
    if kst_now.weekday() == 0 and kst_now.hour < 8: days_since_monday = 7
    recent_monday = (kst_now - timedelta(days=days_since_monday)).strftime("%Y-%m-%d")
    
    # 월요일 오전 8시 평가권 리필 체크
    if profile.get("lastRefillMonday") != recent_monday:
        refill = {"goodTickets": 2, "badTickets": 2, "weeklyTicketsClaimed": False, "lastRefillMonday": recent_monday}
        # 이번 주에 아직 리필 안 한 경우에만, 리필할 칸만 바꿉니다
        db["users"].update_one({"_id": email, "profile.lastRefillMonday": {"$ne": recent_monday}},
                               {"$set": {f"profile.{k}": v for k, v in refill.items()}})
        profile.update(refill)

    # 유저가 참여 중인 클럽 방 정보 가공 (시간 검사 코드가 삭제되어 매우 가벼워짐!)
    my_rooms_cursor = db["rooms"].find({"members": email})
    my_rooms = []
    
    club_today = club_day_key(datetime.utcnow() + timedelta(hours=9))
    rooms_list = list(my_rooms_cursor)
    # 모든 클럽의 멤버 프로필을 DB에 한 번만 물어봐요 (멤버 수만큼 따로 묻지 않게)
    all_member_emails = {m for room in rooms_list for m in room.get("members", [])}
    member_profiles = {u["_id"]: u["profile"] for u in db["users"].find({"_id": {"$in": list(all_member_emails)}},
                                                                       {f"profile.{k}": 1 for k in PUBLIC_PROFILE_FIELDS}) if "profile" in u}
    for room in rooms_list:
        today_attended = room.get("attendance", {}).get(club_today, [])
        members_profiles = []
        for member_email in room["members"]:
            if member_email in member_profiles:
                prof = public_profile(member_profiles[member_email])
                prof["email"] = member_email
                members_profiles.append(prof)
        my_rooms.append({ 
            "room_code": room["_id"], 
            "room_name": room["name"], 
            "members": members_profiles, 
            "agendas": [agenda_for_client(a) for a in room.get("agendas", [])],
            "messages": room.get("messages", [])[-CHAT_SEND_LIMIT:],  # 화면에는 최근 100개만
            "events": room.get("events", []),
            "current_mission": mission_for_client(room.get("current_mission"), email),
            "attendance_today": today_attended,
            "i_attended_today": email in today_attended,
            "club_score": room.get("club_score", 0),
            "last_week_result": room.get("last_week_result"),
            "minigames": [minigame_for_client(g) for g in room.get("minigames", [])[-10:]][::-1],  # 최신순
        })

    # 전국구 통합 랭킹 Top 10 가공
    # 전체 유저를 다 가져와 정렬하지 않고, DB가 정렬해서 10명만 보내줘요
    top_users = db["users"].find({"profile": {"$exists": True}}, {f"profile.{k}": 1 for k in PUBLIC_PROFILE_FIELDS}).sort("profile.price", -1).limit(10)
    global_ranking = [public_profile(u.get("profile")) for u in top_users]

    # 🏆 클럽 랭킹 Top 10 (누적 미션 점수) + 내 클럽 순위
    # 🔒 방 코드는 '입장 코드'라서 남의 클럽 코드는 내려주지 않습니다. (내 클럽인지만 표시)
    my_codes = {r["room_code"] for r in my_rooms}
    def club_entry(r):
        return {"room_name": r.get("name", ""), "member_count": len(r.get("members", [])), "is_mine": r["_id"] in my_codes,
                "club_score": r.get("club_score", 0), "last_week_result": r.get("last_week_result")}
    top_clubs = list(db["rooms"].find({"club_score": {"$gt": 0}}, {"name": 1, "members": 1, "club_score": 1, "last_week_result": 1}).sort("club_score", -1).limit(10))
    club_ranking = [dict(club_entry(r), rank=i + 1) for i, r in enumerate(top_clubs)]
    my_club_ranks = []
    for r in my_rooms:
        sc = r["club_score"]
        rank = db["rooms"].count_documents({"club_score": {"$gt": sc}}) + 1 if sc > 0 else None
        my_club_ranks.append({"room_code": r["room_code"], "room_name": r["room_name"], "member_count": len(r["members"]), "club_score": sc, "rank": rank, "last_week_result": r.get("last_week_result")})
    
    # 글로벌 확성기 1시간 만료 체크
    sys_data = db["system"].find_one({"_id": "global"})
    megaphone_msg = ""
    if sys_data and sys_data.get("megaphone"):
        mega_time_str = sys_data.get("megaphone_time")
        if mega_time_str:
            mega_time = parse_time_safe(mega_time_str)
            if mega_time and datetime.utcnow() <= mega_time + timedelta(hours=1):
                megaphone_msg = sys_data.get("megaphone")
            else:
                db["system"].update_one({"_id": "global"}, {"$set": {"megaphone": "", "megaphone_time": None}})

    daily_event_msg = sys_data.get("daily_event_msg", "") if sys_data else ""
    daily_event_id = sys_data.get("daily_event_id", "none") if sys_data else "none"  # 화면이 평가 예상 금액에 반영하도록
    champion = bool(top_clubs) and email in top_clubs[0].get("members", [])
    title_catalog = evaluate_titles(email, profile, len(my_rooms), champion)
    noti_doc = db["users"].find_one({"_id": email}, {"noti": 1, "noti_seen": 1}) or {}
    noti = noti_doc.get("noti", [])
    if "noti_seen" not in noti_doc:  # 이 기능 전 알림은 이미 읽은 걸로 쳐요 (처음부터 빨간 숫자가 뜨지 않게)
        db["users"].update_one({"_id": email}, {"$set": {"noti_seen": noti}})
        noti_unread = 0
    else:
        noti_unread = count_unread_noti(noti, noti_doc.get("noti_seen") or [])
    return {
        "isNewUser": False, "profile": hide_anonymous_evaluators(profile), "noti": noti, "noti_unread": noti_unread, "title_catalog": title_catalog,
        "my_rooms": my_rooms, "global_ranking": global_ranking, "club_ranking": club_ranking, "my_club_ranks": my_club_ranks, "megaphone_msg": megaphone_msg,
        "daily_event_msg": daily_event_msg, "daily_event_id": daily_event_id,
    }

# 🆕 새로 가입한 사람의 처음 프로필 (시작 주가 20,000p)
START_PRICE = 20000
NEW_USER_PROFILE = {
    "price": START_PRICE, "basePrice": START_PRICE, "maxPrice": START_PRICE, "minPrice": START_PRICE,
    "status": "active", "goodTickets": 2, "badTickets": 2, "shieldCount": 0, "anonTickets": 0,
    "priceHistory": [START_PRICE], "timeHistory": ["시작"], "profileTheme": "none", "ownedThemes": ["none"], "badges": [],
}

def repair_missing_start_price():
    """2026-07 보안 수정 이후 가입한 사람은 시작 주가 20,000p 없이 0p에서 시작했어요 (basePrice도 없음).
    그런 계정에 20,000p를 더해 주고, 그래프도 20,000p씩 올려서 고칩니다. basePrice를 채우니 한 번만 실행돼요."""
    broken = {"profile.name": {"$exists": True}, "profile.basePrice": {"$exists": False}}
    shifted = {"$map": {"input": {"$ifNull": ["$profile.priceHistory", []]}, "in": {"$add": ["$$this", START_PRICE]}}}
    new_price = {"$add": [{"$ifNull": ["$profile.price", 0]}, START_PRICE]}
    for u in db["users"].find(broken, {"_id": 1}):
        r = db["users"].update_one({"_id": u["_id"], **broken}, [{"$set": {
            "profile.price": new_price,
            "profile.basePrice": START_PRICE,
            "profile.maxPrice": {"$max": [START_PRICE, new_price, {"$max": shifted}]},
            "profile.minPrice": {"$min": [START_PRICE, new_price, {"$min": shifted}]},
            "profile.priceHistory": {"$concatArrays": [[START_PRICE], shifted]},
            "profile.timeHistory": {"$concatArrays": [["시작"], {"$ifNull": ["$profile.timeHistory", []]}]},
            "profile.narackStartTime": None, "profile.narackLastHitName": None,
            "profile.narackLastHitEmail": None, "profile.narackHitRooms": [],
        }}])
        if r.modified_count:
            push_noti(u["_id"], "🎁 가입할 때 시작 주가 20,000p가 빠져 있던 오류를 고쳤어요. 20,000p를 더해 드렸어요!")
            print(f"시작 주가 복구: {u['_id']}")

@app.post("/api/save")
def save_user_data(data: UserData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: return {"status": "error", "message": "인증 실패"}
    
    user = db["users"].find_one({"_id": email})
    # 기존 유저가 있으면 프로필 가져오기, 없으면 빈 딕셔너리 생성
    db_profile = user.get("profile", {}) if user else {}
    
    # 🔥 보안 포인트: 허용된 필드만, 검사를 통과한 값만 골라서 업데이트
    # 유저가 강제로 price나 tickets를 조작해서 보내도 여기서 걸러지면 서버는 무시합니다.
    # (nameColor는 '닉네임 컬러 변경권', ownedThemes는 상점 구매로만 바뀝니다)
    incoming = data.profile
    updates = {}

    if "name" in incoming and incoming["name"] != db_profile.get("name"):
        name = incoming["name"].strip() if isinstance(incoming["name"], str) else ""
        if not is_valid_nickname(name):
            return {"status": "error", "message": "닉네임은 2~8자의 한글/영문/숫자만 가능합니다."}
        if db["users"].find_one({"profile.name": name, "_id": {"$ne": email}}):
            return {"status": "error", "message": "이미 사용 중인 닉네임입니다."}
        updates["profile.name"] = name

    if "profileImage" in incoming and incoming["profileImage"] != db_profile.get("profileImage"):
        if incoming["profileImage"] and not is_safe_image_url(incoming["profileImage"]):
            return {"status": "error", "message": "올바르지 않은 프로필 이미지 주소입니다."}
        updates["profile.profileImage"] = incoming["profileImage"] or ""

    if "profileTheme" in incoming and incoming["profileTheme"] != db_profile.get("profileTheme"):
        theme = incoming["profileTheme"]
        if theme != "none" and theme not in db_profile.get("ownedThemes", []):
            return {"status": "error", "message": "보유하지 않은 테마입니다."}
        updates["profile.profileTheme"] = theme

    if "roomAliases" in incoming:
        aliases = incoming["roomAliases"]
        if not isinstance(aliases, dict) or len(aliases) > 100 or not all(
            isinstance(k, str) and isinstance(v, str) and len(k) <= 20 and len(v) <= 30 for k, v in aliases.items()
        ):
            return {"status": "error", "message": "올바르지 않은 방 별명입니다."}
        updates["profile.roomAliases"] = aliases

    if not user:
        # 신규 가입자는 닉네임이 반드시 있어야 합니다.
        if "profile.name" not in updates:
            return {"status": "error", "message": "닉네임을 설정해 주세요."}
        # 시작 주가·평가권 같은 처음 값은 서버가 정해요 (화면이 보낸 값은 믿지 않음)
        start = {f"profile.{k}": v for k, v in NEW_USER_PROFILE.items() if f"profile.{k}" not in updates}
        db["users"].update_one({"_id": email}, {"$set": updates, "$setOnInsert": {**start, "noti": []}}, upsert=True)
    elif updates:
        # 바뀐 필드만 저장해서, 같은 순간 서버가 올린 포인트·알림을 덮어쓰지 않게 합니다.
        db["users"].update_one({"_id": email}, {"$set": updates})
    return {"status": "success"}

@app.post("/api/reward")
def claim_reward(data: RewardData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    user = db["users"].find_one({"_id": email})
    if not user: return {"status": "error", "message": "유저 없음"}
    if user.get("profile", {}).get("status") == "delisted":
        return {"status": "error", "message": "💀 상장폐지 상태에서는 보상을 받을 수 없습니다."}

    kst_now = datetime.utcnow() + timedelta(hours=9)
    server_today_str = kst_now.strftime("%Y-%m-%d")
    time_str = kst_now.strftime("%m.%d %H:%M")
    
    # 🔥 오늘의 이벤트 확인
    sys_data = db["system"].find_one({"_id": "global"}) or {}
    event_id = sys_data.get("daily_event_id", "none")

    msg = ""
    if data.reward_type == 'attendance':
        reward_amount = 150 if event_id == "bull" else 50  # 🐂 불장이면 150p!
        result = db["users"].update_one(
            {"_id": email, "$or": [{"profile.lastDailyAttendance": {"$ne": server_today_str}}, {"profile.lastDailyAttendance": {"$exists": False}}]},
            {"$inc": {"profile.price": reward_amount}, "$set": {"profile.lastDailyAttendance": server_today_str}}
        )
        if result.modified_count == 0: return {"status": "error", "message": "이미 완료하셨습니다!"}
        msg = f"📅 일일 출석 완료! (+{reward_amount}p)"
        
    elif data.reward_type == 'double_attendance':
        reward_amount = 150 if event_id == "bull" else 50
        result = db["users"].update_one(
            {"_id": email, "profile.lastDailyAttendance": server_today_str, "$or": [{"profile.lastDailyAdBonus": {"$ne": server_today_str}}, {"profile.lastDailyAdBonus": {"$exists": False}}]},
            {"$inc": {"profile.price": reward_amount}, "$set": {"profile.lastDailyAdBonus": server_today_str}}
        )
        if result.modified_count == 0: return {"status": "error", "message": "이미 보상을 받았거나 출석을 먼저 해야 합니다."}
        msg = f"🎬 {reward_amount}p가 추가 상승했습니다."

    elif data.reward_type == 'extra_ticket':
        days_since_monday = kst_now.weekday()
        if kst_now.weekday() == 0 and kst_now.hour < 8: days_since_monday = 7
        recent_monday = (kst_now - timedelta(days=days_since_monday)).strftime("%Y-%m-%d")
        result = db["users"].update_one(
            {"_id": email, "$or": [{"profile.lastAdTicketMonday": {"$ne": recent_monday}}, {"profile.lastAdTicketMonday": {"$exists": False}}]},
            {"$inc": {"profile.goodTickets": 1, "profile.badTickets": 1}, "$set": {"profile.lastAdTicketMonday": recent_monday}}
        )
        if result.modified_count == 0: return {"status": "error", "message": "이번 주 광고 보상을 이미 받으셨습니다."}
        msg = "🎬 이번 주 추가 평가권 각 +1장 획득!"

    elif data.reward_type == 'weekly':
        result = db["users"].update_one(
            {"_id": email, "$or": [{"profile.weeklyTicketsClaimed": False}, {"profile.weeklyTicketsClaimed": {"$exists": False}}]},
            {"$inc": {"profile.goodTickets": 1, "profile.badTickets": 1}, "$set": {"profile.weeklyTicketsClaimed": True}}
        )
        if result.modified_count == 0: return {"status": "error", "message": "이미 완료하셨습니다!"}
        msg = "🎁 주간 보너스 평가권 획득!"
    else:
        return {"status": "error", "message": "알 수 없는 보상 타입입니다."}

    if data.reward_type in ['attendance', 'double_attendance']:
        # 그래프 기록·최고가는 필요한 칸만 바꿉니다 (통째로 덮어쓰면 같은 순간의 다른 변경이 사라져요)
        price = db["users"].find_one({"_id": email}, {"profile.price": 1})["profile"]["price"]
        record_price(email, price, time_str)
        db["users"].update_one({"_id": email, "$or": [{"profile.maxPrice": {"$lt": price}}, {"profile.maxPrice": {"$exists": False}}]},
                               {"$max": {"profile.maxPrice": max(price, 20000)}})

    profile = db["users"].find_one({"_id": email})["profile"]
    return {"status": "success", "message": msg, "profile": hide_anonymous_evaluators(profile)}

def count_eval_missions(data: "EvalData"):
    """평가를 한 클럽의 '냉혹한 평가'·'골고루 평가' 미션에 집계합니다. (평가한 사람과 받은 사람이 모두 그 클럽 멤버일 때만)"""
    if not data.room_code: return
    if not db["rooms"].find_one({"_id": data.room_code, "members": {"$all": [data.evaluator_email, data.target_email]}}, {"_id": 1}): return
    update_mission_progress(data.evaluator_email, "use_eval_tickets", 1, data.room_code)
    update_mission_progress(data.evaluator_email, "diverse_eval", 1, data.room_code, unique_key=data.target_email)

@app.post("/api/evaluate")
def evaluate_user(data: EvalData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.evaluator_email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    data.evaluator_email = email
    data.target_email = data.target_email.strip().lower()
    if data.evaluator_email == data.target_email: return {"status": "error", "message": "자신을 평가할 수 없습니다."}
    
    # 1차 방어막: 3초 쿨타임
    if is_spamming(email, "evaluate", 3): return {"status": "error", "message": "요청이 너무 빠릅니다. 잠시 후 다시 시도해 주세요."}
    if data.intensity not in [1, 2, 3]: return {"status": "error", "message": "올바르지 않은 변동 수치입니다."}

    evaluator = db["users"].find_one({"_id": data.evaluator_email})
    target = db["users"].find_one({"_id": data.target_email})
    if not evaluator or not target: return {"status": "error", "message": "유저 정보 없음"}

    evaluator_name = evaluator.get("profile", {}).get("name", "익명")

    # 🔒 같은 투자 클럽(방)에 속한 친구만 평가할 수 있습니다.
    if not db["rooms"].find_one({"members": {"$all": [email, data.target_email]}}, {"_id": 1}):
        return {"status": "error", "message": "같은 투자 클럽에 있는 친구만 평가할 수 있습니다."}
    if data.eval_type not in ("good", "bad"): return {"status": "error", "message": "올바르지 않은 평가 종류입니다."}

    # 🔥 1. 익명권 원자적 차감 (따닥 방지)
    anon_used = False
    if data.is_anonymous and data.eval_type == 'bad':
        anon_update = db["users"].update_one(
            {"_id": data.evaluator_email, "profile.anonTickets": {"$gt": 0}},
            {"$inc": {"profile.anonTickets": -1}}
        )
        if anon_update.modified_count == 0: 
            return {"status": "error", "message": "보유한 익명 암살권이 없습니다."}
        evaluator_name = "익명(???)"
        anon_used = True

    sys_data = db["system"].find_one({"_id": "global"}) or {}
    event_id = sys_data.get("daily_event_id", "none")

    if data.eval_type == 'good':
        # 🔥 호평권 원자적 차감 (따닥으로 한 장에 두 번 평가하는 것 방지)
        good_update = db["users"].update_one(
            {"_id": data.evaluator_email, "profile.goodTickets": {"$gt": 0}},
            {"$inc": {"profile.goodTickets": -1, "profile.stats.goodGiven": 1}}
        )
        if good_update.modified_count == 0: return {"status": "error", "message": "호평권 부족"}

        # 👼 천사의 날이면 1.5배 곱하기!
        multiplier = 1.5 if event_id == "angel" else 1.0
        base_price = target["profile"].get("basePrice", 20000)
        change_amount = eval_amount(target["profile"].get("price", 0), data.intensity * multiplier)  # 그때의 주가 × %
        kst_now = datetime.utcnow() + timedelta(hours=9)

        if "priceHistory" not in target["profile"]:
            db["users"].update_one({"_id": data.target_email, "profile.priceHistory": {"$exists": False}},
                                   {"$set": {"profile.priceHistory": [base_price], "profile.timeHistory": ["시작"]}})

        # 알림 메시지에도 소수점(1.5%)이 제대로 찍히도록 수정
        actual_pct = data.intensity * multiplier
        # 🔥 피평가자 주가도 원자적으로 올립니다 (여러 명이 동시에 평가해도 누락 없음)
        updated_target = db["users"].find_one_and_update(
            {"_id": data.target_email},
            {"$inc": {"profile.price": change_amount},
             "$push": {"noti": noti_each(f"👍 [호평] {evaluator_name}님의 평가 (+{actual_pct}%): {data.reason}")}},
            return_document=ReturnDocument.AFTER
        )
        new_price = updated_target["profile"]["price"]
        record_price(data.target_email, new_price, kst_now.strftime("%m.%d %H:%M"))
        db["users"].update_one({"_id": data.target_email}, {"$max": {"profile.maxPrice": new_price}})
        send_push_notification(data.target_email, "👍 호평 도착!", f"{evaluator_name}님이 주가를 올려주셨습니다!")

        sync_price_state({"_id": data.target_email})  # 30% 위로 회복했으면 나락 탈출

        count_eval_missions(data)
        return {"status": "success", "message": "호평이 즉시 반영되었습니다."}

    else:
        # 🔥 3. 악평권 원자적 차감 (한 번만 차감합니다)
        bad_update = db["users"].update_one(
            {"_id": data.evaluator_email, "profile.badTickets": {"$gt": 0}},
            {"$inc": {"profile.badTickets": -1, "profile.stats.badGiven": 1}}
        )
        if bad_update.modified_count == 0:
            if anon_used:  # 악평권이 없으면 먼저 쓴 익명권은 돌려줍니다.
                db["users"].update_one({"_id": data.evaluator_email}, {"$inc": {"profile.anonTickets": 1}})
            return {"status": "error", "message": "악평권이 부족합니다!"}
        if anon_used:
            add_stat(data.evaluator_email, "anonUsed")

        # 🐻 베어 마켓이면 악평 1.5배 (나중에 승인·재판으로 적용돼도 보낸 날 기준)
        bad_actual_pct = data.intensity * (1.5 if event_id == "bear" else 1.0)

        # 🔥 무지개 반사(실드) 원자적 차감 → 성공하면 악평 무효
        shield_update = db["users"].update_one(
            {"_id": data.target_email, "profile.shieldCount": {"$gt": 0}},
            {"$inc": {"profile.shieldCount": -1}}
        )
        if shield_update.modified_count > 0:
            add_stat(data.target_email, "shieldBlocks")
            remaining = db["users"].find_one({"_id": data.target_email}, {"profile.shieldCount": 1})["profile"].get("shieldCount", 0)
            push_noti(data.target_email, f"🛡️ [무지개 반사 방어 성공!] {evaluator_name}님이 나에게 악평(-{pct_str(bad_actual_pct)}%)을 날렸지만, 방어권이 자동 사용되어 완벽하게 튕겨냈습니다! (남은 방어권: {remaining}개)")
            send_push_notification(data.target_email, "🛡️ 무지개 반사 발동!", f"{evaluator_name}님의 악평을 방어했습니다!")
            push_noti(data.evaluator_email, f"💥 [공격 실패] {target['profile']['name']}님이 '무지개 반사'를 사용하여 악평이 무효화되었습니다!")
            count_eval_missions(data)
            return {"status": "success", "message": f"앗! 상대방이 '무지개 반사'를 사용하여 악평이 튕겨나갔습니다!"}

        # 악평 대기열 추가
        pending_item = {
            "id": str(uuid.uuid4()), 
            "evaluator_email": data.evaluator_email, 
            "evaluator_name": evaluator_name, 
            "intensity": data.intensity, 
            "pct": bad_actual_pct,  # 실제로 깎을 % (베어 마켓이면 1.5배)
            "reason": data.reason, 
            "room_code": data.room_code,  # 어느 클럽에서 악평했는지 (상장폐지 투표 클럽 고를 때 씀)
            "timestamp": datetime.utcnow().isoformat() 
        }
        # $push로 추가만 해서, 같은 순간 바뀐 피평가자의 다른 데이터를 덮어쓰지 않습니다.
        db["users"].update_one({"_id": data.target_email}, {"$push": {"profile.pending_evals": pending_item}})
        send_push_notification(data.target_email, "🚨 악평 도착!", f"{evaluator_name}님이 악평을 날렸습니다. 재판을 열거나 수락하세요!")
        count_eval_missions(data)
        return {"status": "success", "message": "악평 전송 완료! 피평가자의 승인/이의제기를 대기합니다."}

@app.post("/api/evaluate/respond")
def respond_pending_evaluation(data: RespondEvalData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    user = db["users"].find_one({"_id": email})
    if not user: return {"status": "error", "message": "유저 없음"}

    profile = user["profile"]
    pending_list = profile.get("pending_evals", [])
    target_eval = next((e for e in pending_list if e["id"] == data.eval_id), None)
    if not target_eval: return {"status": "error", "message": "해당 악평 안건을 찾을 수 없습니다."}

    kst_now = datetime.utcnow() + timedelta(hours=9)

    if data.action == "approve":
        # 🔥 대기열에서 먼저 원자적으로 꺼냅니다 (따닥으로 두 번 승인되어 두 번 깎이는 것 방지)
        claim = db["users"].update_one({"_id": email, "profile.pending_evals.id": data.eval_id},
                                       {"$pull": {"profile.pending_evals": {"id": data.eval_id}}})
        if claim.modified_count == 0: return {"status": "error", "message": "이미 처리된 악평입니다."}

        apply_bad_eval(email, target_eval, kst_now.strftime("%m.%d %H:%M"),
                       f"👎 [악평 수락] {target_eval['evaluator_name']}님의 악평(-{pct_str(bad_pct(target_eval))}% 적용): {target_eval['reason']}")
        return {"status": "success", "message": "악평을 승인하여 주가 변동이 최종 반영되었습니다."}

    elif data.action == "defend":
        rebuttal = data.rebuttal.strip()
        if not rebuttal: return {"status": "error", "message": "반론을 적어주세요. 클럽 친구들이 악평 사유와 반론을 보고 투표해요."}
        cur_month = datetime.utcnow().strftime("%Y-%m")
        same_month = profile.get("defense_month") == cur_month
        used = (profile.get("defense_count") or 0) if same_month else 0
        if used >= 3: return {"status": "error", "message": "이번 달 이의제기(3회)를 모두 사용했어요."}

        is_anon = target_eval["evaluator_name"] == "익명(???)"
        common_room = db["rooms"].find_one({"members": {"$all": [email, target_eval.get("evaluator_email")]}})
        if not common_room and not is_anon: return {"status": "error", "message": "악평한 친구와 같은 클럽에 있어야 이의제기할 수 있어요."}
        target_room = common_room or db["rooms"].find_one({"members": email})
        if not target_room: return {"status": "error", "message": "재판을 열 클럽이 없어요. 먼저 클럽에 참여해 주세요."}

        # 🔥 대기열 꺼내기 + 소송비 1,000p 차감 + 이번 달 사용 횟수 기록을 한 번에 (따닥 시 두 번 결제/두 번 상정 방지)
        #    횟수는 '읽은 값 그대로일 때만' 바꿔서, 옛 계정의 null 값이어도 오류 없이 처리돼요
        month_filter = {"profile.defense_month": cur_month, "profile.defense_count": profile.get("defense_count")} if same_month \
            else {"profile.defense_month": {"$ne": cur_month}}
        claim = db["users"].find_one_and_update(
            {"_id": email, "profile.pending_evals.id": data.eval_id, "profile.price": {"$gte": 1000}, **month_filter},
            {"$inc": {"profile.price": -1000}, "$set": {"profile.defense_count": used + 1, "profile.defense_month": cur_month},
             "$pull": {"profile.pending_evals": {"id": data.eval_id}}},
            return_document=ReturnDocument.AFTER
        )
        if not claim:
            if profile.get("price", 20000) < 1000: return {"status": "error", "message": "계좌에 1,000p 이상이 있어야 이의제기할 수 있어요."}
            return {"status": "error", "message": "이미 처리된 악평입니다."}
        sync_price_state({"_id": email}, cause={"name": "⚖️ 이의제기 소송비"})

        # 돈을 냈으면 재판부터 확실히 엽니다 (그 뒤 기록이 실패해도 재판은 남아요)
        agenda = {
            "id": str(uuid.uuid4()), "creator_email": email, "target_email": email, "target_name": profile.get("name"),
            "type": "defense",
            "reason": f"[악평 이의제기] {profile.get('name')}님이 {target_eval['evaluator_name']}님의 악평(-{pct_str(bad_pct(target_eval))}%)이 부당하다고 이의를 제기했어요.",
            "eval_reason": target_eval.get("reason", ""), "rebuttal": rebuttal,
            "agreeVotes": 0, "disagreeVotes": 0, "votedUsers": [], "status": "active",
            "associated_eval": target_eval, "deposit": 1000,
            "created_at": datetime.utcnow().isoformat()
        }
        db["rooms"].update_one({"_id": target_room["_id"]}, {"$push": {"agendas": agenda}})
        record_price(email, claim["profile"]["price"], kst_now.strftime("%m.%d %H:%M"))
        add_stat(email, "defenseTotal")
        return {"status": "success", "message": f"⚖️ 이의제기 재판이 열렸어요! (소송 비용 1,000p / 이번 달 남은 기회: {3 - claim['profile']['defense_count']}회)"}

    return {"status": "error", "message": "알 수 없는 요청입니다."}

@app.get("/api/check-nickname")
def check_nickname(nickname: str):
    # 🔒 저장할 때와 같은 규칙(2~8자 한글/영문/숫자)으로 검사합니다
    if not is_valid_nickname(nickname):
        return {"available": False, "message": "닉네임은 2~8자의 한글/영문/숫자만 가능합니다."}

    user = db["users"].find_one({"profile.name": nickname})
    if user: return {"available": False, "message": "이미 사용 중인 닉네임입니다."}
    return {"available": True}

@app.post("/api/room/create")
def create_room(data: RoomData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: 
        return {"status": "error", "message": "인증 실패"}
        
    # 🔥 기존 data.creator_email 에서 data.email 로 올바르게 수정되었습니다!
    if email != data.email.strip().lower(): 
        return {"status": "error", "message": "인증 실패"}
        
    room_name = data.room_name.strip()
    if not room_name: return {"status": "error", "message": "클럽 이름을 입력해 주세요."}
    if db["rooms"].count_documents({"members": email}) >= 20: return {"status": "error", "message": "클럽은 최대 20개까지 가입할 수 있어요."}
    alphabet = string.ascii_letters + string.digits
    code = ''.join(secrets.choice(alphabet) for _ in range(8))
    
    db["rooms"].insert_one({
        "_id": code, 
        "name": room_name, 
        "members": [email], 
        "join_log": [{"email": email, "at": datetime.utcnow().isoformat()}],  # 가입 순서 (상장폐지 투표 클럽 고를 때 씀)
        "agendas": [], 
        "messages": [], 
        "events": []
    })
    return {"status": "success", "room_code": code}

@app.post("/api/room/join")
def join_room(data: RoomData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    if is_spamming(email, "join", 2): return {"status": "error", "message": "방 입장 시도가 너무 빠릅니다. 잠시 후 시도해 주세요."}
    # 방 코드는 대소문자를 구분합니다(8자리 영문 대소문자+숫자). 예전 6자리 코드는 대문자뿐이라 소문자로 입력해도 찾아줍니다.
    code = data.room_code.strip()
    if not code or len(code) > 20: return {"status": "error", "message": "존재하지 않는 코드입니다."}
    room = db["rooms"].find_one({"_id": code})
    if not room and code.upper() != code: room = db["rooms"].find_one({"_id": code.upper()})
    if not room: return {"status": "error", "message": "존재하지 않는 코드입니다."}
    code = room["_id"]
    if email not in room.get("members", []):
        if db["rooms"].count_documents({"members": email}) >= 20: return {"status": "error", "message": "클럽은 최대 20개까지 가입할 수 있어요."}
        db["rooms"].update_one({"_id": code}, {"$addToSet": {"members": email},
                                               "$push": {"join_log": {"$each": [{"email": email, "at": datetime.utcnow().isoformat()}], "$slice": -200}}})
    return {"status": "success", "room_code": code}

@app.post("/api/room/leave")
def leave_room(data: RoomData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    room = db["rooms"].find_one({"_id": data.room_code})
    if not room: return {"status": "error", "message": "방이 존재하지 않습니다."}
    room_members = room.get("members", [])
    user = db["users"].find_one({"_id": email}) or {}
    profile = user.get("profile", {})
    for a in room.get("agendas", []):
        if a.get("status") == "active" and a.get("target_email") == email: return {"status": "error", "message": "도망 금지: 진행 중인 재판이 있어 방을 나갈 수 없습니다."}
    for pe in profile.get("pending_evals", []):
        if pe.get("evaluator_email") in room_members: return {"status": "error", "message": "도망 금지: 대기 중인 악평이 있습니다."}
    if profile.get("narackStartTime") and profile.get("narackLastHitEmail") in room_members: return {"status": "error", "message": "도망 금지: 상장폐지 심사 대기 중입니다."}
    db["rooms"].update_one({"_id": data.room_code}, {"$pull": {"members": email}})
    return {"status": "success"}

@app.post("/api/room/chat")
def send_chat(data: dict, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.get("sender_email"):
        return {"status": "error", "message": "인증 실패"}

    room_code = data.get("room_code")
    if not isinstance(room_code, str): return {"status": "error", "message": "잘못된 요청입니다."}
    message_text = str(data.get("message", "")).strip()
    is_megaphone = data.get("is_megaphone", False) is True

    if not message_text:
        return {"status": "error", "message": "메시지가 비어있습니다."}
    if len(message_text) > 500:
        return {"status": "error", "message": "메시지는 500자까지 보낼 수 있습니다."}
    if is_spamming(email, "chat", 1): return {"status": "error", "message": "메시지를 너무 빨리 보내고 있어요."}

    # 🔒 해당 클럽 멤버만 채팅할 수 있습니다.
    room = db["rooms"].find_one({"_id": room_code}, {"members": 1})
    if not room or email not in room.get("members", []):
        return {"status": "error", "message": "클럽 멤버가 아닙니다."}

    user = db["users"].find_one({"_id": email})
    if not user: return {"status": "error"}

    profile = user.get("profile", {})
    
    # 확성기 사용 시 티켓 원자적 차감 (따닥 방지)
    if is_megaphone:
        mega_update = db["users"].update_one({"_id": email, "profile.clubMegaphones": {"$gt": 0}}, {"$inc": {"profile.clubMegaphones": -1}})
        if mega_update.modified_count == 0:
            return {"status": "error", "message": "확성기 티켓이 부족합니다."}
        update_mission_progress(email, "use_megaphone", 1, room_code)
        add_stat(email, "megaphoneUsed")

    # 저장할 메시지 객체 생성 (안전하게 문자열 시간으로 저장)
    new_message = {
        "sender_email": email,
        "sender_name": profile.get("name", "익명"),  # 🔒 이름은 화면이 보낸 값이 아니라 DB 값을 씁니다 (사칭 방지)
        "message": message_text,
        "is_megaphone": is_megaphone, 
        "timestamp": datetime.utcnow().isoformat() 
    }

    # 🔥 오류 원인 수정: "room_code"가 아니라 "_id"로 방을 찾아 업데이트해야 합니다!
    db["rooms"].update_one(
        {"_id": room_code}, 
        {"$push": {"messages": {"$each": [new_message], "$slice": -MAX_ROOM_MESSAGES}}}
    )
    return {"status": "success"}

@app.post("/api/room/event/add")
def add_room_event(data: EventAddData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.creator_email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    room = db["rooms"].find_one({"_id": data.room_code})
    if not room or email not in room.get("members", []): return {"status": "error", "message": "권한 없음"}
    try:
        start = datetime.strptime(data.start_date, "%Y-%m-%d"); end = datetime.strptime(data.end_date, "%Y-%m-%d")
    except ValueError:
        return {"status": "error", "message": "날짜 형식이 올바르지 않습니다."}
    if end < start or (end - start).days > 366: return {"status": "error", "message": "날짜 범위가 올바르지 않습니다."}
    if not data.title.strip(): return {"status": "error", "message": "일정 내용을 입력해 주세요."}
    if len(room.get("events", [])) >= 300: return {"status": "error", "message": "일정이 너무 많아요. 지난 일정을 지워 주세요."}
    event = { "id": str(uuid.uuid4()), "start_date": data.start_date, "end_date": data.end_date, "title": data.title.strip(), "creator_email": email, "creator_name": (db["users"].find_one({"_id": email}, {"profile.name": 1}) or {}).get("profile", {}).get("name", "익명") }
    db["rooms"].update_one({"_id": data.room_code}, {"$push": {"events": event}})
    return {"status": "success"}

@app.post("/api/room/event/delete")
def delete_room_event(data: EventDeleteData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.deleter_email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    room = db["rooms"].find_one({"_id": data.room_code})
    if not room or email not in room.get("members", []): return {"status": "error", "message": "권한 없음"}
    ev = next((e for e in room.get("events", []) if e.get("id") == data.event_id), None)
    if not ev: return {"status": "error", "message": "이미 삭제된 일정입니다."}
    # 🔒 일정은 만든 사람만 지울 수 있어요 (만든 사람 정보가 없는 옛 일정은 클럽원 누구나)
    if ev.get("creator_email") and ev["creator_email"] != email: return {"status": "error", "message": "일정을 만든 사람만 삭제할 수 있습니다."}
    db["rooms"].update_one({"_id": data.room_code}, {"$pull": {"events": {"id": data.event_id}}})
    return {"status": "success"}

@app.post("/api/agenda/create")
def create_agenda(data: AgendaData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.creator_email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    if is_spamming(email, "agenda", 3): return {"status": "error", "message": "요청이 너무 빠릅니다."}

    user = db["users"].find_one({"_id": email})
    if not user: return {"status": "error", "message": "유저 정보가 없습니다."}

    room = db["rooms"].find_one({"_id": data.room_code})
    if not room or email not in room.get("members", []): return {"status": "error", "message": "클럽 멤버가 아닙니다."}

    if data.target_email == email: return {"status": "error", "message": "자기 자신은 대상으로 정할 수 없습니다."}
    if data.target_email not in room.get("members", []): return {"status": "error", "message": "이 클럽의 멤버만 대상으로 정할 수 있습니다."}
    if any(a.get("status") == "active" and a.get("type") == data.agenda_type and a.get("target_email") == data.target_email for a in room.get("agendas", [])):
        return {"status": "error", "message": "이미 진행 중인 같은 투표가 있습니다."}
    target = db["users"].find_one({"_id": data.target_email})
    target_name = target.get("profile", {}).get("name", "알 수 없음") if target else "알 수 없음"
    profile = user.get("profile", {})

    if data.agenda_type == "kick":
        agenda = {
            "id": str(uuid.uuid4()), "creator_email": email, "target_email": data.target_email, "target_name": target_name,
            "type": data.agenda_type,
            "reason": f"[클럽 내보내기 투표] {profile.get('name')}님이 {target_name}님을 내보내자고 건의했습니다.\n[사유]: {data.reason}",
            "agreeVotes": 0, "disagreeVotes": 0, "votedUsers": [], "status": "active",
            "deposit": 0,
            "created_at": datetime.utcnow().isoformat()
        }
        db["rooms"].update_one({"_id": data.room_code}, {"$push": {"agendas": agenda}})
        return {"status": "success", "message": "내보내기 투표가 시작되었습니다!"}

    if data.agenda_type == "revival":
        if not target or target.get("profile", {}).get("status") != "delisted":
            return {"status": "error", "message": "상장폐지된 친구만 재상장 투표를 열 수 있습니다."}
        reason = f"[재상장 투표] {profile.get('name')}님이 {target_name}님의 재상장을 건의했습니다.\n[사유]: {data.reason}"
        if not open_revival_agenda(data.room_code, data.target_email, target_name, email, reason):
            return {"status": "error", "message": "이미 진행 중인 재상장 투표가 있습니다."}
        push_noti(data.target_email, f"🌱 [재상장 투표] {profile.get('name')}님이 나의 재상장 투표를 열었습니다!")
        return {"status": "success", "message": "재상장 투표가 시작되었습니다!"}

    return {"status": "error", "message": "잘못된 안건 타입입니다."}

@app.post("/api/agenda/vote")
def vote_agenda(data: VoteData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.voter_email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    if data.vote_type not in ("agree", "disagree"): return {"status": "error", "message": "올바르지 않은 투표입니다."}

    room = db["rooms"].find_one({"_id": data.room_code})
    if not room or email not in room.get("members", []): return {"status": "error", "message": "방이 없거나 해당 클럽의 멤버가 아닙니다."}

    # 🔥 진행 중(active)이고 아직 투표 안 한 안건에만, 원자적으로 한 표를 더합니다.
    #    (이미 끝난 재판에 투표해 판결이 반복되거나, 동시 투표로 표가 사라지는 문제 방지)
    vote_field = "agendas.$.agreeVotes" if data.vote_type == "agree" else "agendas.$.disagreeVotes"
    vote_res = db["rooms"].update_one(
        {"_id": data.room_code, "agendas": {"$elemMatch": {"id": data.agenda_id, "status": "active", "votedUsers": {"$ne": email}}}},
        {"$push": {"agendas.$.votedUsers": email}, "$inc": {vote_field: 1}}
    )
    if vote_res.modified_count == 0:
        a = next((x for x in room.get("agendas", []) if x.get("id") == data.agenda_id), None)
        if not a: return {"status": "error", "message": "안건을 찾을 수 없습니다."}
        if email in a.get("votedUsers", []): return {"status": "error", "message": "이미 투표하셨습니다."}
        return {"status": "error", "message": "이미 종료된 안건입니다."}

    room = db["rooms"].find_one({"_id": data.room_code})
    target_agenda = next((x for x in room.get("agendas", []) if x.get("id") == data.agenda_id), None)
    if not target_agenda: return {"status": "success", "message": "투표 완료"}

    total_members = len(room.get("members", []))
    required_votes = (total_members // 2) + 1
    time_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%m.%d %H:%M")

    # 안건을 닫는 데 성공한 요청만 판결을 집행합니다 (동시에 두 명이 마지막 표를 넣어도 한 번만)
    if target_agenda["agreeVotes"] >= required_votes:
        if not close_agenda(data.room_code, data.agenda_id, "resolved"): return {"status": "success", "message": "투표 완료"}
        return {"status": "resolved", "message": execute_verdict(data.room_code, target_agenda, time_str)}
    if target_agenda["disagreeVotes"] >= required_votes:
        if not close_agenda(data.room_code, data.agenda_id, "rejected"): return {"status": "success", "message": "투표 완료"}
        return {"status": "resolved", "message": execute_rejection(target_agenda, time_str)}
    return {"status": "success", "message": "투표 완료"}

# 상품별로 프로필에서 늘려줄 필드
ITEM_FIELDS = {
    "nickname_color_ticket": ("nickname_color_tickets", "🎨 닉네임 컬러 변경권"),
    "club_megaphone": ("clubMegaphones", "📢 클럽 확성기"),
    "shield_ticket": ("shieldCount", "🌈 무지개 반사 방어권"),
    "anon_ticket": ("anonTickets", "👻 익명 암살권"),
}

def set_global_megaphone(profile: dict, text) -> None:
    text = str(text or "").strip()[:100]
    db["system"].update_one(
        {"_id": "global"},
        {"$set": {"megaphone": f"[{profile.get('name', '익명')}] {text}", "megaphone_time": datetime.utcnow().isoformat()}},
        upsert=True
    )

@app.post("/api/shop/buy")
def buy_shop_item(data: dict, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.get("email"): return {"status": "error", "message": "인증 실패"}

    item_type = data.get("item_type")
    extra_data = data.get("extra_data", "")
    if not isinstance(item_type, str): return {"status": "error", "message": "잘못된 요청입니다."}

    # 🔥 중앙 관리되는 가격표에서 포인트 가격을 가져옵니다.
    if item_type not in SHOP_PRICES or "point" not in SHOP_PRICES[item_type]:
        return {"status": "error", "message": "알 수 없는 상품이거나 포인트로 구매할 수 없습니다."}
    if item_type == "megaphone" and not str(extra_data or "").strip():
        return {"status": "error", "message": "확성기 메시지를 입력해 주세요."}

    cost = SHOP_PRICES[item_type]["point"]
    inc = {"profile.price": -cost}
    if item_type in ITEM_FIELDS: inc[f"profile.{ITEM_FIELDS[item_type][0]}"] = 1

    # 🔥 잔고 확인 + 차감 + 지급을 한 번에 (따닥으로 한 번 값에 두 개 받는 것 방지)
    updated = db["users"].find_one_and_update(
        {"_id": email, "profile.price": {"$gte": cost}},
        {"$inc": inc},
        return_document=ReturnDocument.AFTER
    )
    if not updated:
        return {"status": "error", "message": "잔고가 부족합니다."}
    sync_price_state({"_id": email}, cause={"name": "🛒 포인트 상점"})

    profile = updated["profile"]
    if item_type == "megaphone":
        set_global_megaphone(profile, extra_data)
        message = "📢 글로벌 확성기 메시지가 전국구 전광판에 등록되었습니다!"
    else:
        message = f"{ITEM_FIELDS[item_type][1]}을(를) 획득했습니다!"

    return {"status": "success", "message": message, "profile": hide_anonymous_evaluators(profile)}

# 🔒 실제 결제 검증이 아직 없어서, 켜두면 누구나 API로 유료 아이템을 무한히 받을 수 있습니다.
#    친구들끼리 테스트할 때만 Render 환경 변수에 CASH_SHOP_FREE_TEST=true 를 넣어 켜세요.
CASH_SHOP_FREE_TEST = os.getenv("CASH_SHOP_FREE_TEST", "").lower() == "true"
THEME_ITEMS = {"theme_neon": ("neon", "✨ 홀로그램 네온 테마"), "theme_fire": ("fire", "🔥 지옥의 불꽃 테마")}

@app.post("/api/cash-shop/buy")
def buy_cash_item(data: dict, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.get("email"): return {"status": "error", "message": "인증 실패"}
    if not CASH_SHOP_FREE_TEST:
        return {"status": "error", "message": "💳 캐시 상점은 결제 시스템 준비 중입니다. 조금만 기다려 주세요!"}

    item_type = data.get("item_type")
    extra_data = data.get("extra_data", "")
    if not isinstance(item_type, str): return {"status": "error", "message": "잘못된 요청입니다."}

    if item_type in ITEM_FIELDS:
        update = {"$inc": {f"profile.{ITEM_FIELDS[item_type][0]}": 1}}
        message = f"{ITEM_FIELDS[item_type][1]}을(를) 구매했습니다!"
    elif item_type == "fund_pack":
        update = {"$inc": {"profile.price": 10000}}
        message = "💰 긴급 자금 10,000p가 수혈되었습니다!"
    elif item_type in THEME_ITEMS:
        update = {"$addToSet": {"profile.ownedThemes": THEME_ITEMS[item_type][0]}}
        message = f"{THEME_ITEMS[item_type][1]}를 획득했습니다!"
    elif item_type == "megaphone":
        if not str(extra_data or "").strip(): return {"status": "error", "message": "확성기 메시지를 입력해 주세요."}
        update = None
        message = "📢 글로벌 확성기 메시지가 전국구 전광판에 등록되었습니다!"
    else:
        return {"status": "error", "message": "알 수 없는 유료 상품입니다."}

    if update: db["users"].update_one({"_id": email}, update)
    user = db["users"].find_one({"_id": email})
    if not user: return {"status": "error", "message": "유저 없음"}
    profile = user.get("profile", {})
    if item_type == "megaphone": set_global_megaphone(profile, extra_data)

    return {"status": "success", "message": message, "profile": hide_anonymous_evaluators(profile)}

@app.post("/api/room/gamble")
def room_gamble(data: GambleData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.email.strip().lower(): return {"status": "error", "message": "인증 실패"}
    if is_spamming(email, "gamble", 2): return {"status": "error", "message": "천천히 배팅해주세요."}

    user = db["users"].find_one({"_id": email})
    if not user or user["profile"].get("price", 0) < 500: return {"status": "error", "message": "도박장 입장 최소 금액(500p)이 부족합니다."}

    room = db["rooms"].find_one({"_id": data.room_code})
    if not room or email not in room.get("members", []): return {"status": "error", "message": "클럽 멤버가 아닙니다."}

    if data.guess not in ("홀", "짝"): return {"status": "error", "message": "'홀' 또는 '짝'에 배팅해 주세요."}
    dice = random.randint(1, 6)
    is_odd = dice % 2 != 0
    win = is_odd == (data.guess == "홀")
    result_str = "홀" if is_odd else "짝"

    kst_now = datetime.utcnow() + timedelta(hours=9)
    time_str = kst_now.strftime("%m.%d %H:%M")

    # 🔥 잔고 확인과 증감을 한 번에 (동시 배팅으로 잔고가 꼬이는 것 방지)
    updated = db["users"].find_one_and_update(
        {"_id": email, "profile.price": {"$gte": 500}},
        {"$inc": {"profile.price": 500 if win else -500}},
        return_document=ReturnDocument.AFTER
    )
    if not updated: return {"status": "error", "message": "도박장 입장 최소 금액(500p)이 부족합니다."}
    if not win: sync_price_state({"_id": email}, cause={"name": "🎲 홀짝 도박"})
    profile = updated["profile"]

    if win:
        chat_msg = f"🎲 [도박장] {profile.get('name')}님이 '{data.guess}'에 배팅! ➔ 주사위 {dice} ({result_str}) ➔ 💰 500p 획득!"
        msg = f"🎲 주사위 {dice} ({result_str})! 승리! 💰 500p를 획득하셨습니다!"
    else:
        chat_msg = f"🎲 [도박장] {profile.get('name')}님이 '{data.guess}'에 배팅! ➔ 주사위 {dice} ({result_str}) ➔ 💸 500p 증발..."
        msg = f"🎲 주사위 {dice} ({result_str})... 도박 실패. 💸 500p를 잃으셨습니다."

    update_mission_progress(email, "gamble_play", 1, data.room_code)  # 이기든 지든 이 클럽 '타짜의 품격'에 1판
    add_stat(email, "gamblePlays")

    if "priceHistory" not in profile:
        db["users"].update_one({"_id": email}, {"$set": {"profile.priceHistory": [profile.get("basePrice", 20000)], "profile.timeHistory": ["시작"]}})
    record_price(email, profile["price"], time_str)
    db["rooms"].update_one({"_id": data.room_code}, {"$push": {"messages": {"$each": [{"sender_email": "system", "sender_name": "시스템", "message": chat_msg, "timestamp": datetime.utcnow().isoformat()}], "$slice": -MAX_ROOM_MESSAGES}}})

    return {"status": "success", "message": msg}


# ===================== 🎮 클럽 미니게임 (사다리타기 · 제비뽑기 · N빵 룰렛) =====================
# 🔒 랜덤 결과는 항상 서버가 정합니다. (화면에서 정하면 조작할 수 있으므로)
MINIGAME_MAX_PLAYERS = 10
MINIGAME_KEEP = 20          # 클럽마다 최근 게임 20개만 보관
MINIGAME_DRAW_HOURS = 24    # 제비뽑기 마감 시간
MINIGAME_TEXT_MAX = 20


def make_ladder(n: int) -> dict:
    """n줄 사다리를 만듭니다. 같은 높이에 가로줄이 붙어 있지 않게, 이웃한 줄 사이엔 가로줄이 최소 1개 있게."""
    rows = max(8, n * 2)
    while True:
        rungs = []
        for r in range(rows):
            prev = -2
            for c in range(n - 1):
                if c != prev + 1 and random.random() < 0.45:
                    rungs.append([r, c]); prev = c
        if all(any(c == k for _, c in rungs) for k in range(n - 1)): break
    rung_set = {(r, c) for r, c in rungs}
    ends = []
    for start in range(n):
        col = start
        for r in range(rows):
            if (r, col) in rung_set: col += 1
            elif (r, col - 1) in rung_set: col -= 1
        ends.append(col)
    return {"rows": rows, "rungs": rungs, "ends": ends}


def split_amount(total: int, n: int) -> list:
    """총액을 n명에게 1원 단위로 랜덤하게 나눕니다. (합계는 항상 총액과 같음)"""
    units = total
    weights = [random.random() for _ in range(n)]
    s = sum(weights) or 1
    shares = [int(units * w / s) for w in weights]
    for i in random.sample(range(n), n)[: units - sum(shares)]: shares[i] += 1  # 남은 1원 조각을 랜덤하게 배분
    return shares


def minigame_for_client(g: dict) -> dict:
    """화면에 보낼 게임 정보. 🔒 제비뽑기의 아직 안 뽑은 제비(tickets)는 절대 내려주지 않습니다."""
    return {k: v for k, v in g.items() if k != "tickets"}


def room_system_message(room_code: str, text: str):
    db["rooms"].update_one({"_id": room_code}, {"$push": {"messages": {"$each": [{"sender_email": "system", "sender_name": "시스템", "message": text, "is_megaphone": False, "timestamp": datetime.utcnow().isoformat()}], "$slice": -MAX_ROOM_MESSAGES}}})


def count_minigame_mission(room_code: str, emails):
    """'운명 공동체' 미션: 미니게임 참가를 하루 1번씩 셉니다."""
    day = club_day_key(datetime.utcnow() + timedelta(hours=9))
    for e in emails:
        update_mission_progress(e, "minigame_play", 1, room_code, unique_key=day)


def finish_draw(room_code: str, game: dict, auto: bool = False):
    """제비뽑기 마감: (자동 마감이면) 안 뽑은 사람에게 남은 제비를 나눠주고 결과를 라운지에 남깁니다."""
    drawn = list(game.get("drawn", []))
    if auto:
        done = {d["email"] for d in drawn}
        tickets = game.get("tickets", [])
        for i, e in enumerate([p for p in game["participants"] if p not in done]):
            drawn.append({"email": e, "win": tickets[len(game.get("drawn", [])) + i], "auto": True})
    res = db["rooms"].update_one(
        {"_id": room_code, "minigames": {"$elemMatch": {"id": game["id"], "status": "open"}}},
        {"$set": {"minigames.$.status": "done", "minigames.$.drawn": drawn, "minigames.$.draw_count": len(drawn)}}
    )
    if res.modified_count == 0: return  # 이미 다른 요청이 마감함
    add_stat([d["email"] for d in drawn if d.get("auto") and d["win"]], "penaltyHits")
    names = game.get("names", {})
    winners = [names.get(d["email"], "?") for d in drawn if d["win"]]
    room_system_message(room_code, f"🎟️ [제비뽑기 결과] '{game['prize']}' 당첨: {', '.join(winners)}" + (" (24시간이 지나 남은 제비는 자동으로 뽑았어요)" if auto else ""))


class MinigameCreateData(BaseModel):
    room_code: str
    type: str                                   # ladder / draw / split
    participants: list[str]
    results: list[str] = []                     # 사다리: 결과 칸 (참가자 수만큼)
    prize: str = ""                             # 제비뽑기: 당첨 문구 (예: 밥값)
    prize_count: int = 1                        # 제비뽑기: 당첨 장수
    total: int = 0                              # N빵 룰렛: 총 금액(원)
    title: str = ""                             # 게임 제목 (선택)

class MinigameDrawData(BaseModel):
    room_code: str
    game_id: str


@app.post("/api/room/minigame/create")
def create_minigame(data: MinigameCreateData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: return {"status": "error", "message": "인증 실패"}
    if is_spamming(email, "minigame", 5): return {"status": "error", "message": "게임은 5초에 한 번만 만들 수 있어요."}
    room = db["rooms"].find_one({"_id": data.room_code, "members": email}, {"members": 1})
    if not room: return {"status": "error", "message": "클럽 멤버가 아닙니다."}
    if data.type not in ("ladder", "draw", "split"): return {"status": "error", "message": "알 수 없는 게임이에요."}

    # 🔒 참가자는 이 클럽 멤버만, 중복 없이 2~10명
    participants = []
    for p in data.participants:
        p = str(p).strip().lower()
        if p in room["members"] and p not in participants: participants.append(p)
    n = len(participants)
    if n < 2 or n > MINIGAME_MAX_PLAYERS: return {"status": "error", "message": f"참가자는 2~{MINIGAME_MAX_PLAYERS}명이어야 해요."}

    profiles = {u["_id"]: u.get("profile", {}).get("name", "알 수 없음") for u in db["users"].find({"_id": {"$in": participants + [email]}}, {"profile.name": 1})}
    names = {p: profiles.get(p, "알 수 없음") for p in participants}
    title = data.title.strip()[:MINIGAME_TEXT_MAX]
    game = {"id": str(uuid.uuid4()), "type": data.type, "creator_email": email, "creator_name": profiles.get(email, "알 수 없음"),
            "participants": participants, "names": names, "title": title, "created_at": datetime.utcnow().isoformat()}
    # 이름은 화면에 그대로 쓰이므로 순서 리스트도 같이 둡니다 (이메일에 '.'이 있어 DB 키로 쓰기 불편)
    order_names = [names[p] for p in participants]

    if data.type == "ladder":
        results = [str(r).strip()[:MINIGAME_TEXT_MAX] for r in data.results][:n]
        results += [""] * (n - len(results))
        if not any(results):
            # 결과 칸을 모두 비우면: 무작위 1칸만 '당첨', 나머지는 '통과'
            results[random.randrange(n)] = "당첨"
        results = [r or "통과" for r in results]
        ladder = make_ladder(n)
        outcome = [results[ladder["ends"][i]] for i in range(n)]
        game.update({"status": "done", "results": results, "ladder": ladder, "outcome": outcome})
        add_stat([participants[i] for i in range(n) if outcome[i] != "통과"], "penaltyHits")
        summary = ", ".join(f"{order_names[i]} → {outcome[i]}" for i in range(n))
        msg = f"🪜 [사다리타기{(' · ' + title) if title else ''}] {summary}"
    elif data.type == "draw":
        prize = data.prize.strip()[:MINIGAME_TEXT_MAX] or "당첨"
        k = data.prize_count
        if k < 1 or k >= n: return {"status": "error", "message": f"당첨은 1~{n - 1}장이어야 해요."}
        tickets = [True] * k + [False] * (n - k)
        random.shuffle(tickets)
        game.update({"status": "open", "prize": prize, "prize_count": k, "tickets": tickets, "drawn": [], "draw_count": 0,
                     "ends_at": (datetime.utcnow() + timedelta(hours=MINIGAME_DRAW_HOURS)).isoformat() + "Z"})
        msg = f"🎟️ [제비뽑기] {game['creator_name']}님이 '{prize}' {k}장이 든 제비뽑기를 열었어요! 참가자: {', '.join(order_names)} (24시간 안에 뽑아주세요)"
    else:
        if data.total < 1 or data.total > 10_000_000:
            return {"status": "error", "message": "총 금액은 1원 ~ 1,000만 원까지 넣을 수 있어요."}
        shares = split_amount(data.total, n)
        game.update({"status": "done", "total": data.total, "shares": shares})
        if max(shares) > 0: add_stat([participants[i] for i in range(n) if shares[i] == max(shares)], "splitTop")
        summary = ", ".join(f"{order_names[i]} {shares[i]:,}원" for i in range(n))
        msg = f"🍽️ [N빵 룰렛{(' · ' + title) if title else ''}] 총 {data.total:,}원 → {summary}"

    db["rooms"].update_one({"_id": data.room_code}, {"$push": {"minigames": {"$each": [game], "$slice": -MINIGAME_KEEP}}})
    room_system_message(data.room_code, msg)
    # 사다리·N빵은 만들자마자 모두 참가한 것, 제비뽑기는 각자 뽑을 때 셉니다
    if data.type != "draw": count_minigame_mission(data.room_code, participants)
    return {"status": "success", "message": "게임 결과가 나왔어요!" if data.type != "draw" else "제비뽑기를 열었어요! 참가자들이 뽑을 차례예요.", "game": minigame_for_client(game)}


@app.post("/api/room/minigame/draw")
def draw_lot(data: MinigameDrawData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: return {"status": "error", "message": "인증 실패"}
    if is_spamming(email, "draw", 1): return {"status": "error", "message": "천천히 뽑아주세요."}
    for _ in range(30):
        room = db["rooms"].find_one({"_id": data.room_code, "members": email}, {"minigames": 1})
        if not room: return {"status": "error", "message": "클럽 멤버가 아닙니다."}
        game = next((g for g in room.get("minigames", []) if g.get("id") == data.game_id and g.get("type") == "draw"), None)
        if not game: return {"status": "error", "message": "게임을 찾을 수 없어요."}
        if game.get("status") != "open": return {"status": "error", "message": "이미 끝난 제비뽑기예요."}
        if email not in game["participants"]: return {"status": "error", "message": "이 제비뽑기의 참가자가 아니에요."}
        if any(d["email"] == email for d in game.get("drawn", [])): return {"status": "error", "message": "이미 뽑았어요!"}

        k = game.get("draw_count", 0)
        win = game["tickets"][k]
        # 🔒 내가 읽은 뒤 아무도 안 뽑았을 때만 k번째 제비를 가져갑니다 (동시에 뽑아도 같은 제비 중복 없음)
        res = db["rooms"].update_one(
            {"_id": data.room_code, "minigames": {"$elemMatch": {"id": data.game_id, "status": "open", "draw_count": k}}},
            {"$push": {"minigames.$.drawn": {"email": email, "win": win}}, "$inc": {"minigames.$.draw_count": 1}}
        )
        if res.modified_count == 1: break
    else:
        return {"status": "error", "message": "사람이 몰려서 실패했어요. 다시 뽑아주세요."}

    name = game["names"].get(email, "?")
    room_system_message(data.room_code, f"🎟️ {name}님이 제비를 뽑았어요 → {'🎉 ' + game['prize'] + ' 당첨!' if win else '😮‍💨 통과'}")
    count_minigame_mission(data.room_code, [email])
    if win: add_stat(email, "penaltyHits")
    if k + 1 >= len(game["participants"]):
        game["drawn"] = game.get("drawn", []) + [{"email": email, "win": win}]
        finish_draw(data.room_code, game)
    return {"status": "success", "win": win, "prize": game["prize"], "message": f"🎉 '{game['prize']}' 당첨!" if win else "😮‍💨 통과! 살았다"}


class RoomCodeData(BaseModel):
    room_code: str

class SavingsData(BaseModel):
    room_code: str
    amount: int

@app.post("/api/room/attend")
def club_attend(data: RoomCodeData, authorization: str = Header(None)):
    """클럽 출석: 클럽마다 하루 1번 (아침 8시에 초기화). 미션에 집계하고, 하루 3곳까지 20p씩 줍니다."""
    email = verify_google_token(authorization)
    if not email: return {"status": "error", "message": "인증 실패"}
    day = club_day_key(datetime.utcnow() + timedelta(hours=9))
    # 🔒 멤버인지 + 오늘 아직 출석 안 했는지를 한 번에 확인하고 기록 (따닥 방지)
    room = db["rooms"].find_one_and_update(
        {"_id": data.room_code, "members": email, f"attendance.{day}": {"$ne": email}},
        {"$push": {f"attendance.{day}": email}},
        return_document=ReturnDocument.AFTER
    )
    if not room:
        exists = db["rooms"].find_one({"_id": data.room_code, "members": email}, {"_id": 1})
        return {"status": "error", "message": "오늘은 이미 출석했어요. 내일 아침 8시에 다시 만나요!" if exists else "클럽 멤버가 아닙니다."}

    attended = len(room["attendance"][day])
    members = len(room.get("members", []))
    update_mission_progress(email, "club_attendance", 1, data.room_code)
    record_all_attend_day(data.room_code, email, day, attended, members)
    reward = give_club_attend_reward(email, day) if members >= 2 else 0
    reward_msg = f" +{reward}p" if reward else (" (오늘 출석 보상은 3곳까지 받았어요)" if members >= 2 else "")
    return {"status": "success", "message": f"📅 클럽 출석 완료!{reward_msg} (오늘 {attended}/{members}명 출석)"}


def give_club_attend_reward(email: str, day: str) -> int:
    """클럽 출석 보상: 하루(아침 8시 기준) 3곳까지 20p씩. 지급한 포인트를 돌려줍니다."""
    not_delisted = {"profile.status": {"$ne": "delisted"}}
    inc = {"profile.price": CLUB_ATTEND_REWARD}
    # 오늘 이미 받은 적이 있으면 횟수만 늘리고, 처음이면 날짜를 새로 적습니다. (조건부 업데이트라 동시에 눌러도 3번을 넘지 않음)
    user = db["users"].find_one_and_update(
        {"_id": email, **not_delisted, "profile.clubAttendDay": day, "profile.clubAttendCount": {"$lt": CLUB_ATTEND_REWARD_MAX}},
        {"$inc": {**inc, "profile.clubAttendCount": 1}}, return_document=ReturnDocument.AFTER)
    if not user:
        user = db["users"].find_one_and_update(
            {"_id": email, **not_delisted, "profile.clubAttendDay": {"$ne": day}},
            {"$inc": inc, "$set": {"profile.clubAttendDay": day, "profile.clubAttendCount": 1}}, return_document=ReturnDocument.AFTER)
    if not user: return 0
    # 주가 그래프에도 남깁니다 (기본 출석과 같은 방식)
    profile = user["profile"]
    time_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%m.%d %H:%M")
    if "priceHistory" in profile: record_price(email, profile["price"], time_str)
    if profile["price"] > profile.get("maxPrice", 20000): db["users"].update_one({"_id": email}, {"$max": {"profile.maxPrice": profile["price"]}})
    return CLUB_ATTEND_REWARD

@app.post("/api/room/savings")
def club_savings(data: SavingsData, authorization: str = Header(None)):
    """클럽 적금: 이번 주 미션이 '클럽 적금'일 때만, 목표까지 남은 만큼만 넣을 수 있습니다."""
    email = verify_google_token(authorization)
    if not email: return {"status": "error", "message": "인증 실패"}
    if data.amount < 100 or data.amount % 100 != 0: return {"status": "error", "message": "100p 단위로 넣어 주세요."}
    room = db["rooms"].find_one({"_id": data.room_code, "members": email}, {"current_mission": 1})
    if not room: return {"status": "error", "message": "클럽 멤버가 아닙니다."}
    mission = room.get("current_mission") or {}
    if mission.get("type") != SAVINGS_MISSION: return {"status": "error", "message": "이번 주는 적금 미션이 아니에요."}
    target = mission.get("target_score", 0)
    remaining = target - mission.get("total_score", 0)
    if remaining <= 0: return {"status": "error", "message": "이미 적금 목표를 채웠어요!"}
    # 한 사람이 혼자 다 채우지 못하게: 1인 최대 = 목표의 절반 (100p 단위로 올림)
    my_cap = -(-target // 2 // 100) * 100 if target >= 200 else target
    my_left = my_cap - mission.get("contributions", {}).get(email, 0)
    if my_left <= 0: return {"status": "error", "message": f"한 사람은 목표의 절반({my_cap:,}p)까지만 넣을 수 있어요. 나머지는 친구들에게 맡겨요!"}
    day = club_day_key(datetime.utcnow() + timedelta(hours=9))
    # 오늘 이 클럽에 넣은 금액은 profile.savingsDaily.<클럽코드> 에 {day, amount}로 기록합니다
    key = f"profile.savingsDaily.{data.room_code}"
    user = db["users"].find_one({"_id": email}, {key: 1}) or {}
    today = ((user.get("profile", {}).get("savingsDaily") or {}).get(data.room_code) or {})
    used_today = today.get("amount", 0) if today.get("day") == day else 0
    if used_today >= SAVINGS_DAILY_LIMIT: return {"status": "error", "message": "오늘은 이 클럽에 1,000p를 다 넣었어요. 내일 아침 8시에 또 넣을 수 있어요!"}
    amount = min(data.amount, remaining, my_left, SAVINGS_DAILY_LIMIT - used_today)

    # 1) 잔고가 충분하고 오늘 한도가 남았을 때만 먼저 뺍니다 (동시에 눌러도 한도를 넘지 않게 조건부로)  2) 미션에 넣고  3) 덜 들어간 만큼은 돌려줍니다
    paid = db["users"].find_one_and_update(
        {"_id": email, "profile.price": {"$gte": amount}, f"{key}.day": day, f"{key}.amount": {"$lte": SAVINGS_DAILY_LIMIT - amount}},
        {"$inc": {"profile.price": -amount, f"{key}.amount": amount}})
    if not paid:
        paid = db["users"].find_one_and_update(
            {"_id": email, "profile.price": {"$gte": amount}, f"{key}.day": {"$ne": day}},
            {"$inc": {"profile.price": -amount}, "$set": {key: {"day": day, "amount": amount}}})
    if not paid:
        user = db["users"].find_one({"_id": email}, {"profile.price": 1}) or {}
        if user.get("profile", {}).get("price", 0) < amount: return {"status": "error", "message": "포인트가 부족합니다."}
        return {"status": "error", "message": "동시에 여러 번 넣어서 오늘 한도를 넘었어요. 잠시 후 다시 시도해 주세요."}
    counted = update_mission_progress(email, SAVINGS_MISSION, amount, data.room_code)
    if counted < amount:
        db["users"].update_one({"_id": email}, {"$inc": {"profile.price": amount - counted, f"{key}.amount": -(amount - counted)}})
    sync_price_state({"_id": email}, cause={"name": "🐷 클럽 적금"})
    if counted <= 0: return {"status": "error", "message": "이미 적금 목표를 채웠어요!"}
    add_stat(email, "savingsTotal", counted)
    note = f" (요청한 {data.amount:,}p 중 한도만큼만 넣었어요)" if counted < data.amount else ""
    return {"status": "success", "message": f"🐷 클럽 금고에 {counted:,}p를 넣었어요!{note} 목표를 채우면 월요일에 이자 20%를 붙여 돌려받아요."}

def is_image_bytes(b: bytes) -> bool:
    return (b.startswith(b"\xff\xd8\xff") or b.startswith(b"\x89PNG\r\n\x1a\n") or b[:6] in (b"GIF87a", b"GIF89a")
            or (b[:4] == b"RIFF" and b[8:12] == b"WEBP"))

@app.post("/api/upload")
async def upload_image(image: UploadFile = File(...), authorization: str = Header(None)):
    # 🔒 로그인한 유저만 업로드 가능 (아무나 ImgBB 키를 쓰는 것 방지)
    if not verify_google_token(authorization): raise HTTPException(status_code=401, detail="인증 실패")
    MAX_SIZE = 5 * 1024 * 1024
    contents = await image.read(MAX_SIZE + 1)  # 5MB를 넘는 순간 더 읽지 않아요
    if len(contents) > MAX_SIZE: raise HTTPException(status_code=400, detail="파일 크기는 5MB를 초과할 수 없습니다.")
    # 🔒 화면이 알려준 파일 종류 대신, 파일 앞부분(서명)을 직접 보고 이미지인지 확인합니다
    if not is_image_bytes(contents): raise HTTPException(status_code=400, detail="이미지 파일(JPG·PNG·GIF·WEBP)만 업로드할 수 있습니다.")
    img_b64 = base64.b64encode(contents).decode("utf-8")
    api_key = os.getenv("IMGBB_API_KEY")
    async with httpx.AsyncClient(timeout=20) as client: res = await client.post(f"https://api.imgbb.com/1/upload?key={api_key}", data={"image": img_b64})
    data = res.json()
    if data.get("success"): return {"url": data["data"]["url"]}
    return {"error": "업로드 실패"}

ALLOWED_PUSH_HOSTS = ("fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com", "push.microsoft.com")

@app.post("/api/push/subscribe")
def subscribe_push(data: PushSubscriptionData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: return {"status": "error", "message": "인증 실패"}

    # 🔒 브라우저 공식 푸시 서버 주소만 허용 (서버가 공격자가 정한 주소로 요청을 보내는 SSRF 방지)
    host = urlparse(data.endpoint).hostname or ""
    if not data.endpoint.startswith("https://") or not any(host == d or host.endswith("." + d) for d in ALLOWED_PUSH_HOSTS):
        return {"status": "error", "message": "지원하지 않는 푸시 주소입니다."}

    # 유저 DB에 스마트폰 푸시 알림 주소(subscription) 저장
    db["users"].update_one(
        {"_id": email},
        {"$set": {"push_subscription": data.dict()}}
    )
    return {"status": "success"}

# 기존 스키마들이 모여있는 곳(파일 위쪽)에 아래 클래스를 추가해 주세요.
class TitleData(BaseModel):
    title: str

# 파일 아래쪽 API 모음 쪽에 아래 함수를 추가해 주세요.
@app.post("/api/title/equip")
def equip_title(data: TitleData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email: 
        return {"status": "error", "message": "인증 실패"}

    user = db["users"].find_one({"_id": email})
    if not user: 
        return {"status": "error", "message": "유저 정보 없음"}
        
    profile = user.get("profile", {})
    
    owned_titles = [t for t in (profile.get("titles") or BASIC_TITLES) if t in TITLE_NAMES]
    
    # 칭호를 해제(빈 문자열 "")하거나, 내가 보유한 칭호일 때만 저장 허용
    if data.title != "" and data.title not in owned_titles:
        return {"status": "error", "message": "보유하지 않은 칭호입니다."}

    # DB에 장착한 칭호 업데이트
    db["users"].update_one(
        {"_id": email}, 
        {"$set": {"profile.equippedTitle": data.title, "profile.titles": owned_titles}}
    )
    
    return {"status": "success", "message": "칭호가 멋지게 장착되었습니다!"}

# 🔔 알림 탭을 열면 '지금 있는 알림을 다 읽음'으로 표시 (서버가 가진 목록을 그대로 복사해서 기록)
@app.post("/api/noti/seen")
def mark_noti_seen(authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email:
        return {"status": "error", "message": "인증 실패"}
    db["users"].update_one({"_id": email}, [{"$set": {"noti_seen": {"$ifNull": ["$noti", []]}}}])
    return {"status": "success"}

# --- [신규 추가] 닉네임 컬러 변경 API ---
class ColorChangeData(BaseModel):
    email: str
    color: str

@app.post("/api/profile/change-color")
def change_nickname_color(data: ColorChangeData, authorization: str = Header(None)):
    email = verify_google_token(authorization)
    if not email or email != data.email: 
        return {"status": "error", "message": "인증 실패"}

    user = db["users"].find_one({"_id": email})
    if not user: 
        return {"status": "error", "message": "유저 정보 없음"}

    # 🔒 #RRGGBB 형식만 허용 (색 대신 스크립트를 넣는 공격 방지)
    if not is_valid_hex_color(data.color):
        return {"status": "error", "message": "올바르지 않은 색상 값입니다."}

    # 티켓 1장 원자적 차감 및 새로운 색상 저장
    updated = db["users"].find_one_and_update(
        {"_id": email, "profile.nickname_color_tickets": {"$gt": 0}},
        {"$inc": {"profile.nickname_color_tickets": -1}, "$set": {"profile.nameColor": data.color}},
        return_document=ReturnDocument.AFTER
    )
    if not updated:
        return {"status": "error", "message": "보유한 닉네임 컬러 변경권이 없습니다."}
    return {"status": "success", "message": "닉네임 색상이 화려하게 변경되었습니다!", "profile": hide_anonymous_evaluators(updated["profile"])}
