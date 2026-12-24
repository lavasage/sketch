"""Build SCity review archives from a clean Vite platform release and validate extracted contents."""
import csv, hashlib, json, re, subprocess, sys, zipfile
from pathlib import Path
repo = Path(__file__).resolve().parents[1]
platform = repo/'curriculum/platform'
course = platform/'sketch-3d-studio'
site, checks, out = map(Path,sys.argv[1:])
out.mkdir(parents=True,exist_ok=True)
version = re.search(r'^- 版本：([\d.]+)',(course/'课程.md').read_text('utf8'),re.M)[1]
prefix = course.name+'-v'+version
def require(ok,msg):
    if not ok: raise ValueError(msg)
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def archive(folder,target,root):
    with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=4) as z:
        for f in sorted(folder.rglob('*')):
            if f.is_file(): z.write(f,root+'/'+f.relative_to(folder).as_posix())
    with zipfile.ZipFile(target) as z:
        require(z.testzip() is None,'ZIP 校验失败')
        z.extractall(out.parent/'verify')
    return out.parent/'verify'/root
readme=(platform/'网页说明.md').read_text('utf8')
require('/c/'+prefix+'/index.html' in readme,'入口版本不一致')
for name in ['sketch-companion-win64.zip','sketch_classroom.zip']:
    require(digest(site/'downloads'/name) in readme,'请重新核对交付助手和插件 '+name)
(site/'README.md').write_text(readme,encoding='utf8')
with (site/'IMAGE_INDEX.csv').open(encoding='utf-8-sig',newline='') as f:
    items=[row for row in csv.reader(f) if row][1:]
images={p.relative_to(site).as_posix():digest(p) for p in site.rglob('*') if p.suffix.lower() in {'.png','.webp','.jpg','.jpeg','.svg','.gif','.avif'}}
require(len(items)==len(images) and all(images.get(n)==h and desc.strip() for n,desc,h in items),'图片清单与文件不一致')
require((site/'IMAGE_CREDITS.md').is_file(),'缺少图像登记')
files=[p for p in site.rglob('*') if p.suffix in {'.js','.css','.html'}]
text='\n'.join(p.read_text('utf8') for p in files)
require(not re.search(r"""["'(]/(?:blender-lessons|assets|downloads|licenses)/""",text),'静态路径未相对化')
require(not re.search(r'image(?:1|4|5|10|15|21|22|23|24|27|28|29)\.(?:png|webp|jpe?g)',text+'\n'+'\n'.join(images)),'旧图残留')
ids=lambda s:set(re.findall(r'sketch\.[a-z]+\.[a-z0-9-]+',s))
tree=ids((repo/'curriculum/course/knowledge-tree.json').read_text('utf8'))
require(len(tree)==25 and tree==ids((course/'交接说明.md').read_text('utf8')),'知识点对照缺失')
require(sum(map(int,re.findall(r'占总分：(\d+)%',(course/'评价板块.md').read_text('utf8'))))==100,'权重错误')
cp=out/(prefix+'.zip')
folder=archive(course,cp,course.name)
logs=['# SCity 内容包自查','对本次压缩包解压后的课程目录运行平台脚本。']
for tool in ['check_course.py','check_spec.py']:
    r=subprocess.run([sys.executable,'-X','utf8',str(checks/tool),str(folder)],capture_output=True,encoding='utf8')
    print(r.stdout.splitlines()[:1],r.returncode)
    require(r.returncode==0,r.stdout+r.stderr)
    logs.extend(['## '+tool+' · 退出码 0','~~~text\n'+r.stdout.strip()+'\n~~~'])
(out/'验证记录.md').write_text('\n\n'.join(logs)+'\n',encoding='utf8')
wp=out/(course.name+'-web-v'+version+'.zip')
archive(site,wp,prefix)
(out/'SHA256SUMS.txt').write_text(''.join(digest(p)+'  '+p.name+'\n' for p in [cp,wp]),encoding='utf8')
(out/'真机与试课验收表.csv').write_bytes((platform/'验收表.csv').read_bytes())
print('Images',len(images),'web bytes',wp.stat().st_size)

