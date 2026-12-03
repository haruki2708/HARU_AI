# Lists every interface text that goes through tr()/T() (and data-tr in index.html, NAV labels, command descriptions),
# and which have no English yet. python -I tests/i18n_keys.py [--json out.json] [--list]
import re, json, sys, glob
sys.stdout.reconfigure(encoding='utf-8')
keys = []
def unescape(k):
    return k.replace("\\'", "'").replace('\\n', '\n').replace('\\"', '"').replace('\\\\', '\\')
def add(k):
    k = unescape(k)
    if k not in keys: keys.append(k)
LIT = r"'((?:[^'\\]|\\.)*)'"
for f in glob.glob('D:/AI_DESK/src/**/*.js', recursive=True):
    if 'vendor' in f or f.endswith('i18n.js'): continue
    s = open(f, encoding='utf-8').read()
    for m in re.finditer(r"\b(?:tr|T)\(\s*" + LIT, s): add(m.group(1))
    for m in re.finditer(r"\b(?:label|description|hint):\s*" + LIT, s):
        if re.search('[^\x00-\x7f]', m.group(1)): add(m.group(1))
h = open('D:/AI_DESK/src/renderer/index.html', encoding='utf-8').read()
for m in re.finditer(r'data-tr(?:-title)?="([^"]*)"', h): add(m.group(1))
i18n = open('D:/AI_DESK/src/shared/i18n.js', encoding='utf-8').read()
have = set()
m = re.search(r'const EN = (\{.*?\n  \});', i18n, re.S)
if m: have = set(json.loads(m.group(1)).keys())
missing = [k for k in keys if k not in have and re.search('[^\x00-\x7f]', k)]
if '--json' in sys.argv: json.dump(missing, open(sys.argv[sys.argv.index('--json') + 1], 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(keys), 'texts,', len(missing), 'without English')
if '--list' in sys.argv:
    for k in missing: print(repr(k))
