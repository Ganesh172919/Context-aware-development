"""Server-rendered HTML templates for the dashboard. No React, no npm, no build step."""

def _base(title: str, content: str, active: str = "") -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>{title} — CodeForge AI</title>
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
:root{{--bg:#0a0a0f;--bg2:#12121a;--bg3:#1a1a2e;--fg:#e2e8f0;--fg2:#94a3b8;--accent:#6366f1;--accent2:#8b5cf6;--green:#22c55e;--red:#ef4444;--yellow:#eab308;--border:#1e293b;--radius:10px;--font:system-ui,-apple-system,'Segoe UI',sans-serif;--mono:'SF Mono',SFMono-Regular,ui-monospace,'Cascadia Code',monospace}}
body{{font-family:var(--font);background:var(--bg);color:var(--fg);min-height:100vh;display:flex}}
a{{color:var(--accent);text-decoration:none}}a:hover{{text-decoration:underline}}
.sidebar{{width:240px;background:var(--bg2);border-right:1px solid var(--border);padding:1rem 0;position:fixed;height:100vh;overflow-y:auto;display:flex;flex-direction:column}}
.sidebar .logo{{padding:1rem 1.2rem;font-size:1.3rem;font-weight:700;background:linear-gradient(135deg,var(--accent),var(--accent2));-webkit-background-clip:text;-webkit-text-fill-color:transparent;border-bottom:1px solid var(--border);margin-bottom:.5rem}}
.sidebar a{{display:flex;align-items:center;gap:.6rem;padding:.6rem 1.2rem;color:var(--fg2);font-size:.85rem;transition:all .15s}}
.sidebar a:hover,.sidebar a.active{{background:var(--bg3);color:var(--fg);text-decoration:none}}
.sidebar a.active{{border-left:3px solid var(--accent);padding-left:calc(1.2rem - 3px)}}
.sidebar .section-title{{padding:.8rem 1.2rem .3rem;font-size:.7rem;text-transform:uppercase;letter-spacing:.08em;color:var(--fg2);opacity:.6}}
.main{{margin-left:240px;flex:1;padding:2rem;max-width:1200px}}
h1{{font-size:1.6rem;margin-bottom:1.2rem;font-weight:600}}
h2{{font-size:1.1rem;margin-bottom:.8rem;font-weight:600;color:var(--fg2)}}
.card{{background:var(--bg2);border:1px solid var(--border);border-radius:var(--radius);padding:1.2rem;margin-bottom:1rem}}
.card h3{{font-size:.95rem;margin-bottom:.6rem}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:1rem}}
.stat{{text-align:center;padding:1.5rem}}.stat .value{{font-size:2rem;font-weight:700;background:linear-gradient(135deg,var(--accent),var(--accent2));-webkit-background-clip:text;-webkit-text-fill-color:transparent}}.stat .label{{font-size:.8rem;color:var(--fg2);margin-top:.3rem}}
.badge{{display:inline-block;padding:.15rem .5rem;border-radius:20px;font-size:.7rem;font-weight:600}}
.badge-green{{background:rgba(34,197,94,.15);color:var(--green)}}.badge-yellow{{background:rgba(234,179,8,.15);color:var(--yellow)}}.badge-red{{background:rgba(239,68,68,.15);color:var(--red)}}.badge-blue{{background:rgba(99,102,241,.15);color:var(--accent)}}
textarea,input[type=text],select{{width:100%;padding:.6rem .8rem;background:var(--bg3);border:1px solid var(--border);border-radius:6px;color:var(--fg);font-family:var(--mono);font-size:.85rem;resize:vertical}}
textarea:focus,input:focus,select:focus{{outline:none;border-color:var(--accent)}}
select{{cursor:pointer;appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%2394a3b8' d='M6 8L1 3h10z'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right .8rem center}}
button,.btn{{padding:.55rem 1.2rem;background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:.85rem;font-weight:500;transition:opacity .15s}}
button:hover,.btn:hover{{opacity:.85}}
.btn-outline{{background:transparent;border:1px solid var(--border);color:var(--fg)}}
.btn-sm{{padding:.3rem .7rem;font-size:.75rem}}
.output{{background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:1rem;margin-top:1rem;font-family:var(--mono);font-size:.82rem;white-space:pre-wrap;max-height:600px;overflow-y:auto;line-height:1.6}}
.output code{{background:var(--bg3);padding:.15rem .4rem;border-radius:4px}}
.flex{{display:flex;gap:.8rem;align-items:center}}.flex-between{{display:flex;justify-content:space-between;align-items:center}}
.mt-1{{margin-top:.5rem}}.mt-2{{margin-top:1rem}}.mb-1{{margin-bottom:.5rem}}.mb-2{{margin-bottom:1rem}}
.form-group{{margin-bottom:1rem}}.form-group label{{display:block;font-size:.8rem;color:var(--fg2);margin-bottom:.3rem}}
.tabs{{display:flex;gap:0;border-bottom:1px solid var(--border);margin-bottom:1rem}}
.tab{{padding:.5rem 1rem;cursor:pointer;font-size:.85rem;color:var(--fg2);border-bottom:2px solid transparent;transition:all .15s}}
.tab:hover{{color:var(--fg)}}.tab.active{{color:var(--accent);border-bottom-color:var(--accent)}}
pre{{background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:1rem;overflow-x:auto;font-family:var(--mono);font-size:.82rem;line-height:1.6}}
table{{width:100%;border-collapse:collapse}}th,td{{padding:.5rem .8rem;text-align:left;border-bottom:1px solid var(--border);font-size:.85rem}}th{{color:var(--fg2);font-weight:500;font-size:.75rem;text-transform:uppercase;letter-spacing:.05em}}
.loading{{display:inline-block;width:16px;height:16px;border:2px solid var(--border);border-top-color:var(--accent);border-radius:50%;animation:spin .6s linear infinite}}
@keyframes spin{{to{{transform:rotate(360deg)}}}}
.toast{{position:fixed;top:1rem;right:1rem;padding:.8rem 1.2rem;background:var(--bg2);border:1px solid var(--border);border-radius:var(--radius);font-size:.85rem;z-index:9999;animation:slideIn .3s ease}}
@keyframes slideIn{{from{{transform:translateX(100%);opacity:0}}to{{transform:translateX(0);opacity:1}}}}
@media(max-width:768px){{.sidebar{{display:none}}.main{{margin-left:0}}}}
</style>
</head>
<body>
<nav class="sidebar">
<div class="logo">⚡ CodeForge AI</div>
<div class="section-title">Generate</div>
<a href="/" class="{'active' if active=='home' else ''}">🏠 Dashboard</a>
<a href="/ui/generate" class="{'active' if active=='generate' else ''}">✨ Code Generation</a>
<a href="/ui/scaffold" class="{'active' if active=='scaffold' else ''}">📁 Project Scaffold</a>
<a href="/ui/multifile" class="{'active' if active=='multifile' else ''}">📦 Multi-File Gen</a>
<a href="/ui/api-from-schema" class="{'active' if active=='apischema' else ''}">🔌 API from Schema</a>
<div class="section-title">Analyze</div>
<a href="/ui/review" class="{'active' if active=='review' else ''}">🔍 Code Review</a>
<a href="/ui/explain" class="{'active' if active=='explain' else ''}">📖 Explain Code</a>
<a href="/ui/profile" class="{'active' if active=='profile' else ''}">📊 Perf Profiler</a>
<a href="/ui/deps" class="{'active' if active=='deps' else ''}">📦 Dep Analyzer</a>
<a href="/ui/diff" class="{'active' if active=='diff' else ''}">📝 Diff Summary</a>
<div class="section-title">Transform</div>
<a href="/ui/refactor" class="{'active' if active=='refactor' else ''}">🔧 Refactor</a>
<a href="/ui/fix" class="{'active' if active=='fix' else ''}">🐛 Fix My Code</a>
<a href="/ui/convert" class="{'active' if active=='convert' else ''}">🔄 Convert Lang</a>
<a href="/ui/strip" class="{'active' if active=='strip' else ''}">✂️ Strip Boilerplate</a>
<div class="section-title">Tools</div>
<a href="/ui/sql" class="{'active' if active=='sql' else ''}">🗃️ NL to SQL</a>
<a href="/ui/regex" class="{'active' if active=='regex' else ''}">🔤 Regex Builder</a>
<a href="/ui/shell" class="{'active' if active=='shell' else ''}">💻 Shell Commands</a>
<a href="/ui/docs" class="{'active' if active=='docs' else ''}">📄 Doc Generator</a>
<div class="section-title">Learn</div>
<a href="/ui/learn" class="{'active' if active=='learn' else ''}">🎓 Learning Mode</a>
<div class="section-title">System</div>
<a href="/ui/history" class="{'active' if active=='history' else ''}">💬 History</a>
<a href="/ui/snippets" class="{'active' if active=='snippets' else ''}">📋 Snippets</a>
<a href="/ui/plugins" class="{'active' if active=='plugins' else ''}">🧩 Plugins</a>
<a href="/ui/settings" class="{'active' if active=='settings' else ''}">⚙️ Settings</a>
<a href="/ui/metrics" class="{'active' if active=='metrics' else ''}">📈 Metrics</a>
</nav>
<div class="main">{content}</div>
</body></html>"""


def _js_post(endpoint: str, form_fields: list[tuple[str,str,str]], output_id: str = "output") -> str:
    fields_js = ",".join([f'"{name}":document.getElementById("{eid}").value' for name, eid, _ in form_fields])
    return f"""<script>
async function submitForm(){{
  const btn=document.getElementById('submitBtn');const out=document.getElementById('{output_id}');
  btn.disabled=true;btn.innerHTML='<span class="loading"></span> Processing...';out.textContent='Generating...';
  try{{
    const r=await fetch('{endpoint}',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{{fields_js}}})}}); 
    const d=await r.json();
    if(d.content){{out.innerHTML=formatOutput(d.content);}}
    else if(d.error){{out.textContent='Error: '+d.error;}}
    else{{out.textContent=JSON.stringify(d,null,2);}}
  }}catch(e){{out.textContent='Error: '+e.message;}}
  btn.disabled=false;btn.textContent='Submit';
}}
function formatOutput(text){{
  let h=text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  h=h.replace(/```(\\w*)\\n([\\s\\S]*?)```/g,function(m,lang,code){{
    return '<div style="position:relative"><div style="position:absolute;right:8px;top:8px"><button class="btn-sm btn-outline" onclick="navigator.clipboard.writeText(this.parentElement.parentElement.querySelector(\\'code\\').textContent)">Copy</button></div><pre><code>'+code+'</code></pre></div>';
  }});
  h=h.replace(/\\*\\*(.+?)\\*\\*/g,'<strong>$1</strong>');
  h=h.replace(/^### (.+)$/gm,'<h3 style="margin:1rem 0 .5rem;font-size:.95rem">$1</h3>');
  h=h.replace(/^## (.+)$/gm,'<h2 style="margin:1rem 0 .5rem">$1</h2>');
  h=h.replace(/^# (.+)$/gm,'<h1 style="margin:1rem 0 .5rem">$1</h1>');
  h=h.replace(/^- (.+)$/gm,'• $1');
  return h;
}}
</script>"""


def _lang_select(eid: str = "language") -> str:
    langs = ["python","javascript","typescript","go","rust","java","csharp","ruby","php","swift","kotlin","c","cpp","html","css","sql","bash","text"]
    opts = "".join(f'<option value="{l}">{l.title()}</option>' for l in langs)
    return f'<select id="{eid}">{opts}</select>'


def _feature_form(title: str, active: str, endpoint: str, fields: list[tuple[str,str,str,str]], extra_html: str = "") -> str:
    form_parts = []
    js_fields = []
    for label, eid, ftype, placeholder in fields:
        if ftype == "textarea":
            form_parts.append(f'<div class="form-group"><label>{label}</label><textarea id="{eid}" rows="10" placeholder="{placeholder}"></textarea></div>')
        elif ftype == "select-lang":
            form_parts.append(f'<div class="form-group"><label>{label}</label>{_lang_select(eid)}</div>')
        elif ftype == "text":
            form_parts.append(f'<div class="form-group"><label>{label}</label><input type="text" id="{eid}" placeholder="{placeholder}"></div>')
        js_fields.append((label.lower().replace(" ","_").replace(":",""), eid, ftype))
    form_html = "\n".join(form_parts)
    return _base(title, f"""<h1>{title}</h1>
<div class="card">{form_html}{extra_html}
<button id="submitBtn" onclick="submitForm()">Submit</button></div>
<div id="output" class="output" style="min-height:100px"></div>
{_js_post(endpoint, js_fields)}""", active)


def dashboard_page(stats: dict) -> str:
    features = stats.get("features", [])
    feature_rows = ""
    for f in features:
        feature_rows += f'<tr><td>{f["feature"]}</td><td>{f["count"]}</td><td>{f.get("total_tokens_in",0) or 0}</td><td>{f.get("avg_duration",0) or 0:.0f}ms</td><td><span class="badge badge-green">{f.get("successes",0)}</span> <span class="badge badge-red">{f.get("failures",0)}</span></td></tr>'
    totals = stats.get("totals", {})
    return _base("Dashboard", f"""
<h1>⚡ CodeForge AI Dashboard</h1>
<div class="grid">
<div class="card stat"><div class="value">{totals.get('requests',0)}</div><div class="label">Total Requests</div></div>
<div class="card stat"><div class="value">{totals.get('tokens_in',0)+totals.get('tokens_out',0)}</div><div class="label">Total Tokens</div></div>
<div class="card stat"><div class="value">{stats.get('active_sessions',0)}</div><div class="label">Active Sessions</div></div>
<div class="card stat"><div class="value">{stats.get('plugins_loaded',0)}</div><div class="label">Plugins Loaded</div></div>
</div>
<div class="card"><h3>Feature Usage (Last 24h)</h3><table><thead><tr><th>Feature</th><th>Requests</th><th>Tokens In</th><th>Avg Duration</th><th>Status</th></tr></thead><tbody>{feature_rows if feature_rows else '<tr><td colspan="5" style="text-align:center;color:var(--fg2)">No requests yet</td></tr>'}</tbody></table></div>
<div class="grid">
<div class="card"><h3>Quick Start</h3><p style="color:var(--fg2);font-size:.85rem;line-height:1.6">Use the sidebar to access all 18 AI-powered developer tools. Each tool accepts your input and returns AI-generated results with syntax highlighting and copy support.</p>
<div class="mt-2"><a href="/ui/generate" class="btn">Start Generating Code →</a></div></div>
<div class="card"><h3>API Access</h3><p style="color:var(--fg2);font-size:.85rem;line-height:1.6">All features available via REST API. View the complete API documentation:</p>
<div class="mt-2"><a href="/docs" class="btn btn-outline">OpenAPI Docs →</a></div></div>
</div>""", "home")


def generate_page() -> str:
    return _feature_form("✨ Code Generation", "generate", "/api/v1/generate",
        [("Prompt:", "prompt", "textarea", "Describe the code you want to generate..."),
         ("Language:", "language", "select-lang", ""),
         ("Framework (optional):", "framework", "text", "e.g. FastAPI, Express, Axum...")])


def scaffold_page() -> str:
    return _feature_form("📁 Project Scaffold", "scaffold", "/api/v1/scaffold",
        [("Project Description:", "prompt", "textarea", "Describe the project you want to scaffold..."),
         ("Language/Framework:", "language", "select-lang", "")])


def multifile_page() -> str:
    return _feature_form("📦 Multi-File Generation", "multifile", "/api/v1/multifile",
        [("Project Description:", "prompt", "textarea", "Describe the multi-file project..."),
         ("Language:", "language", "select-lang", "")])


def review_page() -> str:
    return _feature_form("🔍 Code Review", "review", "/api/v1/review",
        [("Code to Review:", "prompt", "textarea", "Paste your code here..."),
         ("Language:", "language", "select-lang", "")])


def refactor_page() -> str:
    return _feature_form("🔧 Refactoring Engine", "refactor", "/api/v1/refactor",
        [("Code to Refactor:", "prompt", "textarea", "Paste code here..."),
         ("Refactoring Goal:", "goal", "text", "e.g. extract function, reduce complexity..."),
         ("Language:", "language", "select-lang", "")])


def explain_page() -> str:
    return _feature_form("📖 Explain Code", "explain", "/api/v1/explain",
        [("Code to Explain:", "prompt", "textarea", "Paste code here..."),
         ("Language:", "language", "select-lang", "")])


def convert_page() -> str:
    return _feature_form("🔄 Convert Language", "convert", "/api/v1/convert",
        [("Source Code:", "prompt", "textarea", "Paste source code..."),
         ("Target Language:", "language", "select-lang", "")])


def fix_page() -> str:
    return _feature_form("🐛 Fix My Code", "fix", "/api/v1/fix",
        [("Broken Code:", "prompt", "textarea", "Paste your broken code..."),
         ("Error/Bug Description:", "error_desc", "text", "Describe the error or bug..."),
         ("Language:", "language", "select-lang", "")])


def api_schema_page() -> str:
    return _feature_form("🔌 API from Schema", "apischema", "/api/v1/api-from-schema",
        [("Schema (JSON/OpenAPI/SQL):", "prompt", "textarea", "Paste your schema..."),
         ("Target Language:", "language", "select-lang", "")])


def sql_page() -> str:
    return _feature_form("🗃️ Natural Language to SQL", "sql", "/api/v1/nl-to-sql",
        [("Query Description:", "prompt", "textarea", "Describe what data you want..."),
         ("Table Schemas:", "schema", "textarea", "Paste your CREATE TABLE statements...")])


def regex_page() -> str:
    return _feature_form("🔤 Regex Builder", "regex", "/api/v1/regex",
        [("What to Match:", "prompt", "textarea", "Describe the pattern in plain English...")])


def shell_page() -> str:
    return _feature_form("💻 Shell Command Generator", "shell", "/api/v1/shell",
        [("Task Description:", "prompt", "textarea", "Describe what you want to do...")])


def docs_page() -> str:
    return _feature_form("📄 Documentation Generator", "docs", "/api/v1/doc-gen",
        [("Source Code:", "prompt", "textarea", "Paste source code files..."),
         ("Language:", "language", "select-lang", "")])


def profile_page() -> str:
    return _feature_form("📊 Performance Profiler", "profile", "/api/v1/profile",
        [("Code to Analyze:", "prompt", "textarea", "Paste code for performance analysis..."),
         ("Language:", "language", "select-lang", "")])


def deps_page() -> str:
    return _feature_form("📦 Dependency Analyzer", "deps", "/api/v1/deps",
        [("Dependency File:", "prompt", "textarea", "Paste requirements.txt, package.json, go.mod, Cargo.toml...")])


def diff_page() -> str:
    return _feature_form("📝 Git Diff Summarizer", "diff", "/api/v1/diff-summary",
        [("Git Diff:", "prompt", "textarea", "Paste your git diff output...")])


def strip_page() -> str:
    return _feature_form("✂️ Boilerplate Stripper", "strip", "/api/v1/strip",
        [("Verbose Code:", "prompt", "textarea", "Paste your verbose code..."),
         ("Language:", "language", "select-lang", "")])


def learn_page() -> str:
    return _feature_form("🎓 Learning Mode", "learn", "/api/v1/learn",
        [("Topic:", "prompt", "text", "e.g. Python closures, Rust ownership, Go concurrency..."),
         ("Language:", "language", "select-lang", "")])


def history_page(conversations: list[dict]) -> str:
    rows = ""
    for c in conversations:
        preview = (c.get("content",""))[:80]
        rows += f'<tr><td><span class="badge badge-blue">{c.get("role","")}</span></td><td>{preview}</td><td style="font-size:.75rem;color:var(--fg2)">{c.get("session_id","")[:8]}</td></tr>'
    return _base("Conversation History", f"""<h1>💬 Conversation History</h1>
<div class="card"><table><thead><tr><th>Role</th><th>Content</th><th>Session</th></tr></thead>
<tbody>{rows if rows else '<tr><td colspan="3" style="text-align:center;color:var(--fg2)">No conversations yet</td></tr>'}</tbody></table></div>""", "history")


def snippets_page(snippets: list[dict]) -> str:
    cards = ""
    for s in snippets:
        preview = (s.get("content",""))[:200]
        cards += f'<div class="card"><div class="flex-between mb-1"><h3>{s.get("title","Untitled")}</h3><span class="badge badge-blue">{s.get("language","")}</span></div><pre style="max-height:150px;overflow:hidden;font-size:.8rem">{preview}</pre></div>'
    return _base("Saved Snippets", f"""<h1>📋 Saved Snippets</h1>
<div class="form-group"><input type="text" id="search" placeholder="Search snippets..." oninput="filterSnippets(this.value)"></div>
{cards if cards else '<div class="card" style="text-align:center;color:var(--fg2)">No snippets saved yet. Generate code to start saving.</div>'}
<script>function filterSnippets(q){{document.querySelectorAll('.card').forEach(c=>c.style.display=c.textContent.toLowerCase().includes(q.toLowerCase())?'':'none')}}</script>""", "snippets")


def plugins_page(plugins_list: list[dict]) -> str:
    cards = ""
    for p in plugins_list:
        status = "badge-green" if p["enabled"] else "badge-red"
        status_text = "Enabled" if p["enabled"] else "Disabled"
        err = f'<div style="color:var(--red);font-size:.8rem;margin-top:.3rem">{p["error"]}</div>' if p.get("error") else ""
        caps = ", ".join(p.get("capabilities",[])) or "No capabilities registered"
        toggle = "disable" if p["enabled"] else "enable"
        cards += f'''<div class="card"><div class="flex-between"><h3>🧩 {p["name"]}</h3><span class="badge {status}">{status_text}</span></div>
<p style="font-size:.8rem;color:var(--fg2);margin:.3rem 0">{caps}</p>{err}
<div class="mt-1"><button class="btn-sm btn-outline" onclick="togglePlugin('{p["name"]}','{toggle}')">{'Disable' if p["enabled"] else 'Enable'}</button>
<button class="btn-sm btn-outline" onclick="reloadPlugin('{p["name"]}')">Reload</button></div></div>'''
    return _base("Plugin Manager", f"""<h1>🧩 Plugins</h1>{cards if cards else '<div class="card" style="text-align:center;color:var(--fg2)">No plugins loaded. Drop .py files in the plugins/ directory.</div>'}
<script>
async function togglePlugin(n,a){{await fetch('/api/v1/plugins/'+n+'/'+a,{{method:'POST'}});location.reload()}}
async function reloadPlugin(n){{await fetch('/api/v1/plugins/'+n+'/reload',{{method:'POST'}});location.reload()}}
</script>""", "plugins")


def settings_page(prefs: dict) -> str:
    theme = prefs.get("theme", "dark")
    lang = prefs.get("default_language", "python")
    return _base("Settings", f"""<h1>⚙️ Settings</h1>
<div class="card"><h3>Preferences</h3>
<div class="form-group"><label>Default Language</label>{_lang_select("pref_lang")}</div>
<div class="form-group"><label>Theme</label><select id="pref_theme"><option value="dark" {'selected' if theme=='dark' else ''}>Dark</option><option value="light" {'selected' if theme=='light' else ''}>Light</option></select></div>
<button onclick="saveSettings()">Save Preferences</button></div>
<div class="card"><h3>Export Data</h3><p style="color:var(--fg2);font-size:.85rem">Download all your sessions, conversations, snippets, and settings.</p>
<div class="mt-1"><button class="btn-outline" onclick="exportData()">📥 Export as JSON</button></div></div>
<script>
async function saveSettings(){{const b={{default_language:document.getElementById('pref_lang').value,theme:document.getElementById('pref_theme').value}};await fetch('/api/v1/preferences',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify(b)}});location.reload()}}
async function exportData(){{const r=await fetch('/api/v1/export');const d=await r.json();const b=new Blob([JSON.stringify(d,null,2)],{{type:'application/json'}});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='codeforge-export.json';a.click()}}
</script>""", "settings")


def metrics_page(usage: dict, db_metrics: dict) -> str:
    return _base("Usage Metrics", f"""<h1>📈 Usage Metrics</h1>
<div class="grid">
<div class="card stat"><div class="value">{usage.get('total_requests',0)}</div><div class="label">Total Requests</div></div>
<div class="card stat"><div class="value">{usage.get('total_tokens_in',0)+usage.get('total_tokens_out',0)}</div><div class="label">Total Tokens</div></div>
<div class="card stat"><div class="value">{usage.get('sessions',0)}</div><div class="label">Active Sessions</div></div>
<div class="card stat"><div class="value">{usage.get('errors',0)}</div><div class="label">Errors</div></div>
</div>
<div class="card"><h3>Detailed Metrics (DB)</h3><pre>{_format_metrics_table(db_metrics)}</pre></div>""", "metrics")


def _format_metrics_table(m: dict) -> str:
    features = m.get("features", [])
    if not features:
        return "No metrics recorded yet."
    lines = [f"{'Feature':<25} {'Requests':>10} {'Tokens In':>12} {'Tokens Out':>12} {'Avg ms':>10}"]
    lines.append("-" * 72)
    for f in features:
        lines.append(f"{f['feature']:<25} {f['count']:>10} {f.get('total_tokens_in',0) or 0:>12} {f.get('total_tokens_out',0) or 0:>12} {f.get('avg_duration',0) or 0:>10.0f}")
    return "\n".join(lines)


def openapi_docs() -> str:
    return _base("API Documentation", """<h1>📖 API Documentation</h1>
<div class="card"><h3>Base URL</h3><pre>http://127.0.0.1:8000/api/v1</pre></div>
<div class="card"><h3>Endpoints</h3><table>
<thead><tr><th>Method</th><th>Path</th><th>Description</th></tr></thead><tbody>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/generate</td><td>Generate code from prompt</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/scaffold</td><td>Generate project scaffold</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/multifile</td><td>Multi-file generation</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/review</td><td>Code review</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/refactor</td><td>Refactor code</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/explain</td><td>Explain code</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/convert</td><td>Convert between languages</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/fix</td><td>Fix broken code</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/api-from-schema</td><td>Generate API from schema</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/nl-to-sql</td><td>Natural language to SQL</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/regex</td><td>Build regex from description</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/diff-summary</td><td>Summarize git diff</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/doc-gen</td><td>Generate documentation</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/profile</td><td>Performance profiling</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/shell</td><td>Generate shell commands</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/strip</td><td>Strip boilerplate</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/deps</td><td>Analyze dependencies</td></tr>
<tr><td><span class="badge badge-green">POST</span></td><td>/api/v1/learn</td><td>Learning mode exercises</td></tr>
<tr><td><span class="badge badge-blue">GET</span></td><td>/api/v1/export</td><td>Export all data as JSON</td></tr>
<tr><td><span class="badge badge-blue">GET</span></td><td>/api/v1/metrics</td><td>Usage metrics</td></tr>
<tr><td><span class="badge badge-blue">GET</span></td><td>/api/v1/plugins</td><td>List plugins</td></tr>
<tr><td><span class="badge badge-blue">GET</span></td><td>/health</td><td>Health check</td></tr>
</tbody></table></div>
<div class="card"><h3>Request Format</h3><pre>{
  "prompt": "Your input text",
  "language": "python",
  "framework": "optional"
}</pre></div>
<div class="card"><h3>Response Format</h3><pre>{
  "content": "Generated output with ```code blocks```",
  "code_blocks": [{"language": "python", "code": "..."}],
  "tokens_in": 150,
  "tokens_out": 500,
  "duration_ms": 1234.5,
  "model": "gpt-4",
  "status": "success"
}</pre></div>""", "")
