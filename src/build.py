# Builds the desktop app page (../app/index.html) from src/.
# Edition: Pro when the private pro/ folder is present (or EDITION=pro), otherwise the open-source Free edition.
import json,re,os,zipfile
d=os.path.dirname(os.path.abspath(__file__)); root=os.path.dirname(d)
r=lambda f: open(os.path.join(d,f),encoding='utf-8').read()
proDir=os.path.join(root,'pro')
edition=os.environ.get('EDITION') or ('pro' if os.path.isdir(proDir) else 'free')
h=r('recorder-v2.html'); blocks=json.loads(r('blocks.json')); js=r('main.js')
for k,v in blocks.items(): js=js.replace('{{'+k+'}}', v)
assert not re.findall(r'\{\{(fixed|worker|merge|prompt|md|models|repair)\}\}',js)
if edition=='pro':
    pr=lambda f: open(os.path.join(proDir,'src',f),encoding='utf-8').read()
    parts=[pr('pro.js'),pr('hub.js'),pr('gemweb.js'),pr('cut.js'),pr('coach.js'),pr('share.js'),pr('chromeext.js')]
    # Claude Desktop extension (.mcpb = zip of manifest + server), shipped inside the Pro app
    with zipfile.ZipFile(os.path.join(proDir,'mcp','nirs-meeting-recorder.mcpb'),'w',zipfile.ZIP_DEFLATED) as z:
        z.write(os.path.join(proDir,'mcp','manifest.json'),'manifest.json')
        z.write(os.path.join(proDir,'mcp','server','index.js'),'server/index.js')
else:
    parts=[r('free.js')]
js='\n'.join([r('desktop.js'),r('notes.js'),r('sendai.js'),r('recsettings.js'),r('importmany.js')]+parts+[js])
css=h[h.index('<style>')+7:h.index('</style>')]+r('extra.css')+r('theme.css')
out=h[:h.index('<style>')+7]+css+'</style>\n</head>\n<body>\n'+r('body.html')+'<script>\n'+js+'\n</script>\n</body>\n</html>\n'
for o in ['../app/index.html']: open(os.path.join(d,o),'w',encoding='utf-8').write(out)
import tempfile; open(os.path.join(tempfile.gettempdir(),'a.js'),'w',encoding='utf-8').write(js); print('built',edition,len(out))
