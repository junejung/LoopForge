#!/usr/bin/env bash
# Seeds the local requirement-space preview started by workbench-dev.sh.
# Run by hand only. Preview-only rows (people, the deterministic mock CLI and
# the roles that use it) go straight into the preview MySQL, because the
# public API only offers real CLIs; everything else goes through the API.
set -euo pipefail

API="${LOOPFORGE_API:-http://127.0.0.1:18765}"
MYSQL_CONTAINER="${LF_MYSQL_CONTAINER:-lf-workbench-mysql}"
PROJECT="${LF_PROJECT:-proj-mall}"
export LF_SESSION_SECRET="${LF_SESSION_SECRET:-lf-workbench-preview}"

sql() { docker exec -i "$MYSQL_CONTAINER" mysql --default-character-set=utf8mb4 -uroot -proot loopforge 2>/dev/null; }

curl -fsS "$API/api/auth/current" >/dev/null || { echo "API $API is unavailable; run scripts/workbench-dev.sh first" >&2; exit 1; }

python3 - "$API" "$PROJECT" <<'PY' | sql
import json, sys
project = sys.argv[2]
now = "NOW(3)"
people = [(9001, "linxia", "Lin Xia", "Product"), (9002, "zhouyu", "Zhou Yu", "Design"), (9003, "chenmo", "Chen Mo", "Frontend"), (9004, "xunuo", "Xu Nuo", "Backend"), (9005, "gaoyang", "Gao Yang", "QA"),
          (9100, "tester", "Test account", "Self-test")]
print("SET NAMES utf8mb4;")
for uid, login, cn, dept in people:
    print(f"INSERT INTO users (id, staff_id, login_name, chinese_name, dept_id, dept_name, platform_role, created_at, updated_at) VALUES ({uid}, {uid}, '{login}', '{cn}', 0, '{dept}', 'user', {now}, {now}) ON DUPLICATE KEY UPDATE chinese_name=VALUES(chinese_name), dept_name=VALUES(dept_name);")
ex = {"id": "mock", "name": "Demo executor", "kind": "mock", "binary": "", "args": [], "protocol": "events-v1"}
print("INSERT INTO executors (id, name, kind, payload) VALUES ('mock', 'Demo executor', 'mock', %s) ON DUPLICATE KEY UPDATE payload=VALUES(payload);" % json.dumps(json.dumps(ex, ensure_ascii=False), ensure_ascii=False))
agents = [
    ("wb-fe-architect", "Frontend architect", "Break pages into components and propose the frontend plan"),
    ("wb-fe-dev", "Frontend developer", "Implement pages and interactions from the plan"),
    ("wb-be-architect", "Backend architect", "Design APIs and the data model"),
    ("wb-be-dev", "Backend developer", "Implement APIs, migrations and unit tests"),
    ("wb-qa", "QA engineer", "Write and run acceptance cases"),
]
analyst = ("wb-analyst", "Requirements analyst", "Read the requirement and produce a structured analysis: goals, scope, acceptance criteria, risks and open questions",
    "You are a requirements analyst. Work only from the requirement text in the task input; you do not need to read or write the code repository.\n"
    "Write a Markdown requirements analysis containing: 1. Goal (one sentence) 2. Scope (what is and is not in scope) 3. Acceptance criteria (testable items) 4. Risks 5. Open questions.\n"
    "When done, give this analysis as your final reply.")
for aid, name, desc in agents + [analyst[:3]]:
    executor = "codebuddy" if aid == analyst[0] else "mock"
    a = {"id": aid, "name": name, "version": 1, "projectId": project, "description": desc, "instructions": analyst[3] if aid == analyst[0] else desc, "executorId": executor}
    print("INSERT INTO agents (id, name, payload, updated_at) VALUES ('%s', '%s', %s, %s) ON DUPLICATE KEY UPDATE name=VALUES(name), payload=VALUES(payload), updated_at=VALUES(updated_at);" % (aid, name, json.dumps(json.dumps(a, ensure_ascii=False), ensure_ascii=False), now))
PY

python3 - "$API" "$PROJECT" <<'PY'
import base64, datetime, hashlib, hmac, json, os, sys, urllib.request, urllib.error
api, project = sys.argv[1], sys.argv[2]
people = {9001: ("linxia", "Lin Xia"), 9002: ("zhouyu", "Zhou Yu"), 9003: ("chenmo", "Chen Mo"), 9004: ("xunuo", "Xu Nuo"), 9005: ("gaoyang", "Gao Yang")}

def cookie(uid):
    # Same format as auth.SignUser, signed with the preview's session secret.
    login, cn = people[uid]
    payload = json.dumps({"id": uid, "staffId": uid, "loginName": login, "chineseName": cn, "deptId": 0, "deptName": "", "isGuest": False,
                          "authTime": datetime.datetime.now(datetime.timezone.utc).isoformat()}, ensure_ascii=False, separators=(",", ":")).encode()
    b64 = base64.urlsafe_b64encode(payload).rstrip(b"=").decode()
    sig = hmac.new(os.environ["LF_SESSION_SECRET"].encode(), b64.encode(), hashlib.sha256).hexdigest()
    return f"agentflow_user={b64}.{sig}"

def call(method, path, body=None, ok=(200, 201), who=None):
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    headers = {"Content-Type": "application/json"}
    if who:
        headers["Cookie"] = cookie(who)
    req = urllib.request.Request(api + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")
        if e.code in ok:
            return json.loads(msg)
        raise SystemExit(f"{method} {path} -> {e.code}: {msg}")

if not any(p.get("id") == project for p in call("GET", "/api/projects") or []):
    call("POST", "/api/projects", {"id": project, "key": "MALL", "name": "Points mall", "description": "Points mall and member benefits"})
proj = call("GET", f"/api/projects/{project}")
proj["ownerId"] = 9001
proj["members"] = [{"userId": uid, "role": "member"} for uid in (9001, 9002, 9003, 9004, 9005, 9100)]
call("PUT", "/api/projects", proj)

call("PUT", "/api/sandboxes", {"id": "wb-local", "name": "Local sandbox", "projectId": project, "driver": "local"})

def sop(wid, name, lane, steps, description=None):
    nodes, edges = [], []
    for i, (nid, label, typ, agent) in enumerate(steps):
        n = {"id": nid, "name": label, "type": typ, "maxAttempts": 1, "maxReworks": 2, "position": {"x": 0, "y": i * 120}}
        if typ == "agent":
            n["agentId"], n["metricStage"] = agent, "development"
        elif typ == "script":
            n["script"], n["scriptLanguage"], n["metricStage"] = "echo 'Tests 12/12 passed'", "shell", "testing"
        else:
            n["metricStage"] = "none"
        nodes.append(n)
        if i:
            edges.append({"id": f"e{i}", "source": steps[i - 1][0], "target": nid, "when": "success"})
    nodes[1]["rejectTo"] = steps[0][0]
    wf = {"id": wid, "name": name, "version": 1, "status": "published", "projectId": project, "description": description or name + ": plan → review → implement → verify",
          "sandboxProfileId": "wb-local", "sopLane": lane, "nodes": nodes, "edges": edges}
    old = next((w for w in call("GET", "/api/workflows") if w.get("id") == wid), None)
    if old:
        wf["revision"], wf["version"] = old.get("revision", 0), old.get("version", 1)
    call("PUT", "/api/workflows", wf)

sop("wb-fe-sop", "Frontend delivery LOOP", "frontend", [("fe-plan", "Frontend plan", "agent", "wb-fe-architect"), ("fe-review", "Plan review", "approval", ""),
    ("fe-dev", "Page implementation", "agent", "wb-fe-dev"), ("fe-test", "Automated tests", "script", "")])
sop("wb-be-sop", "Backend delivery LOOP", "backend", [("be-api", "API design", "agent", "wb-be-architect"), ("be-review", "API review", "approval", ""),
    ("be-dev", "API implementation", "agent", "wb-be-dev"), ("be-test", "API tests", "script", "")])
sop("wb-real-analysis", "Requirements analysis LOOP (real AI)", "product", [("ra-analyze", "Requirements analysis", "agent", "wb-analyst"), ("ra-review", "Confirm analysis", "approval", "")],
    "Runs for real with the CodeBuddy key you set in Settings: the AI produces a requirements analysis, then a person confirms it. No code repository needed; good for self-testing.")

title = "Points mall · redemption flow redesign"
existing = next((s for s in call("GET", f"/api/spaces?projectId={project}") if s.get("title") == title), None)
if existing:
    print("Space already exists:", existing["id"])
    raise SystemExit(0)

space = call("POST", "/api/spaces", who=9001, body={"projectId": project, "title": title,
    "summary": "Cut points redemption from 4 steps to 2: pick a variant and confirm directly on the product page, and recommend alternatives when stock runs out. Target redemption conversion rate +15%.",
    "creatorTitle": "Product", "members": [{"userId": 9002, "title": "Design"}, {"userId": 9003, "title": "Frontend"}, {"userId": 9004, "title": "Backend"}, {"userId": 9005, "title": "QA"}]})
sid = space["id"]
base = f"/api/spaces/{sid}"
call("POST", base + "/messages", who=9001, body={"body": "Goal for this round: cut redemption from 4 steps to 2. I wrote the acceptance criteria and boundaries in the requirement brief, so please take a look first."})
doc = call("POST", base + "/artifacts", who=9001, body={"kind": "doc", "title": "Requirement brief", "format": "markdown", "announce": True,
    "summary": "Two-step redemption, alternatives when out of stock, guidance when points are short",
    "body": "# Points redemption redesign\n\n## Goal\n- Cut redemption from 4 steps to 2\n- Raise the redemption conversion rate by 15%\n\n## Scope\n1. Pick a variant and confirm redemption on the product page\n2. Recommend alternatives at a similar price when out of stock\n3. Point users to earning tasks when points are short\n\n## Acceptance\n- [ ] Redemption completes within 2 steps\n- [ ] Alternatives are recommended when out of stock\n- [ ] A failed redemption can be retried without deducting points twice\n"})
thread = call("POST", base + "/threads", who=9003, body={"title": "Stock counting basis"})
call("POST", base + "/messages", who=9003, body={"threadId": thread["id"], "body": "Is stock counted per SKU or per SPU? The alternative recommendations need it."})
call("POST", base + "/messages", who=9001, body={"threadId": thread["id"], "body": "Per SKU; when recommending, prefer the same SPU."})
call("POST", base + "/requirement", who=9001, body={"title": "Points redemption redesign (4 steps → 2 steps)", "priority": "high",
    "description": "Cut points redemption from 4 steps to 2: pick a variant and confirm directly on the product page, and recommend alternatives when stock runs out. Target redemption conversion rate +15%."})
proto_html = """<!doctype html><html><head><meta charset=utf-8><style>
body{margin:0;font:14px -apple-system,system-ui,sans-serif;background:#f6f6f4;color:#1c1c1a;display:flex;justify-content:center}
.p{width:300px;padding:18px}.card{background:#fff;border-radius:14px;padding:16px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.img{height:150px;border-radius:10px;background:linear-gradient(135deg,#ffe2c7,#ffc1a6);margin-bottom:12px}
.row{display:flex;gap:8px;margin:12px 0}.sku{flex:1;border:1px solid #e3e3df;border-radius:8px;padding:8px;text-align:center;cursor:pointer}
.sku.on{border-color:#e8590c;color:#e8590c;background:#fff4ec}.btn{width:100%;border:0;border-radius:10px;padding:12px;background:#e8590c;color:#fff;font-weight:600;cursor:pointer}
.ok{text-align:center;padding:30px 0}.muted{color:#888;font-size:12px}</style></head><body><div class=p><div class=card id=app></div></div>
<script>
let sku='Standard',step=1;const app=document.getElementById('app');
function render(){if(step===1){app.innerHTML='<div class=img></div><b>Insulated mug · 500ml</b><div class=muted>2,400 points · 32 left</div><div class=row>'+['Standard','Gift box'].map(s=>'<div class="sku'+(s===sku?' on':'')+'" data-s="'+s+'">'+s+'</div>').join('')+'</div><button class=btn id=go>Redeem now</button>';
app.querySelectorAll('.sku').forEach(e=>e.onclick=()=>{sku=e.dataset.s;render()});document.getElementById('go').onclick=()=>{step=2;render()}}
else{app.innerHTML='<div class=ok><div style="font-size:36px">✓</div><b>Redeemed</b><p class=muted>'+sku+' · ships within 3 days</p><button class=btn id=back>Keep browsing</button></div>';document.getElementById('back').onclick=()=>{step=1;render()}}}
render();
</script></body></html>"""
proto = call("POST", base + "/artifacts", who=9002, body={"kind": "prototype", "title": "Redemption flow prototype", "format": "html", "announce": True,
    "summary": "Pick a variant on the product page → confirm redemption, done in 2 steps", "body": proto_html})
call("POST", base + "/messages", who=9002, body={"body": "You can click through the prototype on the right: variant switching and the success page are both done."})
api_doc = call("POST", base + "/artifacts", who=9004, body={"kind": "api", "title": "Redemption API contract", "format": "markdown", "announce": True,
    "summary": "POST /exchange、GET /exchange/alternatives",
    "body": "## POST /api/points/exchange\nRequest: `{ skuId, quantity, idempotencyKey }`\n\nResponse: `{ orderId, pointsLeft }`\n\nErrors: `STOCK_EMPTY` (with alternatives), `POINTS_NOT_ENOUGH`\n\n## GET /api/points/exchange/alternatives?skuId=\nReturns alternatives at the same price, preferring the same SPU"})
call("POST", base + "/sops", who=9004, body={"workflowIds": ["wb-fe-sop", "wb-be-sop"], "inputs": [doc["id"], proto["id"], api_doc["id"]]})
print("Space created:", sid)
PY
echo "Preview data ready: $API/#/collaboration"
