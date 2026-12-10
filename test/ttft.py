import json, time, base64, sys, io, urllib.request, os, re
from PIL import Image
K = re.search(r'GROQ_API_KEY=\s*"?([^"\r\n]+)', open(os.path.expanduser('~/.config/watch/.env')).read()).group(1)
def stream(body):
    body['stream'] = True
    req = urllib.request.Request('https://api.groq.com/openai/v1/chat/completions', data=json.dumps(body).encode(), headers={'Authorization': 'Bearer ' + K, 'Content-Type': 'application/json', 'User-Agent': 'hwdesk-test'})
    t0 = time.time(); first = None; reason_first = None; text = ''
    with urllib.request.urlopen(req) as r:
        for line in r:
            line = line.decode().strip()
            if not line.startswith('data:') or line == 'data: [DONE]': continue
            d = json.loads(line[5:])['choices'][0]['delta']
            if d.get('reasoning') and reason_first is None: reason_first = time.time() - t0
            if d.get('content'):
                if first is None: first = time.time() - t0
                text += d['content']
    return first, reason_first, time.time() - t0, text
def img(path, crop=None, w=1600):
    im = Image.open(path)
    if crop: im = im.crop(crop)
    s = min(1, w / im.width); im = im.resize((int(im.width * s), int(im.height * s)))
    b = io.BytesIO(); im.convert('RGB').save(b, 'JPEG', quality=85); return 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode(), len(b.getvalue())
P = 'Transcribe every numbered answer on this homework, one per line.'
for name, (u, n) in [('full 1600', img('page.jpg')), ('full 1024', img('page.jpg', w=1024)), ('crop lines 1024', img('page.jpg', (40, 160, 1240, 760), 1024)), ('one line 800', img('page.jpg', (40, 300, 1240, 420), 800))]:
    for extra in [{}, {'reasoning_effort': 'none'}]:
        try:
            f, rf, tot, t = stream({'model': 'qwen/qwen3.8-27b', 'max_tokens': 600, **extra, 'messages': [{'role': 'user', 'content': [{'type': 'text', 'text': P}, {'type': 'image_url', 'image_url': {'url': u}}]}]})
            print(f'vision {name:16} {n//1024:4}KB {str(extra):28} first word {f and round(f*1000)}ms  reasoning-start {rf and round(rf*1000)}  total {round(tot*1000)}ms')
        except Exception as e: print('vision', name, extra, 'ERR', str(e)[:120])
Q = 'Explain step by step, giving the reason for each step, how to solve 2x^2 = 18. Plain text.'
for m, extra in [('openai/gpt-oss-120b', {'reasoning_effort': 'low'}), ('openai/gpt-oss-20b', {'reasoning_effort': 'low'}), ('qwen/qwen3.8-27b', {'reasoning_effort': 'none'}), ('qwen/qwen3.8-27b', {})]:
    try:
        f, rf, tot, t = stream({'model': m, 'max_tokens': 800, **extra, 'messages': [{'role': 'user', 'content': Q}]})
        print(f'text {m:22} {str(extra):30} first word {f and round(f*1000)}ms reasoning-start {rf and round(rf*1000)} total {round(tot*1000)}ms')
    except Exception as e: print('text', m, extra, 'ERR', str(e)[:160])
