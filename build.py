"""Build app/index.html from src/index.src.html + src/words.txt. Run: python3 build.py"""
import re, pathlib
root = pathlib.Path(__file__).parent
s = (root / 'src/index.src.html').read_text()
words = sorted(w for w in (root / 'src/words.txt').read_text().split() if re.fullmatch('[a-z]{2,11}', w))
prev, out = '', []
for w in words:  # front coding: capital = letters shared with previous word (A=0), then the rest
    n = 0
    while n < min(len(prev), len(w)) and prev[n] == w[n]: n += 1
    out.append(chr(65 + n) + w[n:]); prev = w
s = s.replace('@@DICT@@', ''.join(out))
HEAD = '''<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><link rel="icon" href="icon-180.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Words Fighting"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'''
SW = "<script>if('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(()=>{});</script>"
(root / 'app/index.html').write_text(s.replace('<!--PWA-->', HEAD).replace('<!--SW-->', SW))
print(len(words), 'words; wrote app/index.html')
