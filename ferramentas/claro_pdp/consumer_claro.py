# -*- coding: utf-8 -*-
# Consumidor dos zips da Claro (paralelo): claim atomico via rename .rdy -> .busy_<pid>.
# Para cada zip: descompacta -> _run_claro.py (extrai e grava FATURA_CLARO_DADOS_EXTRAIDOS, dedup por uid)
# -> rclone copy para gdrive:Faturas/sp_<seq> -> claro_link_od.py grava os links -> marca done/<seq>.
# Copia versionada do C:\claro_bf\consumer_v2.py (backfill de agosto), agora parte do modulo Claro da extensao:
# fica rodando a espera de zips (nao sai mais com ALLDONE). Parar = criar C:\claro_bf\STOP2.
import os, sys, glob, time, zipfile, shutil, subprocess, re
ROOT=os.environ.get("CLARO_ROOT", r"C:\claro_bf")
DONE=os.path.join(ROOT,"done"); FAILED=os.path.join(ROOT,"failed"); EXD=os.environ.get("CLARO_EXD", os.path.join(ROOT,"ex"))
for d in (DONE,FAILED,EXD): os.makedirs(d,exist_ok=True)
LOG=os.path.join(ROOT,"consumer.log")
TAG=str(os.getpid())
WORKERS=sys.argv[1] if len(sys.argv)>1 else "6"
PY=os.environ.get("CLARO_PY") or r"C:\Users\AlissonGonçalvesRodr\OneDrive - AMEnergia\Área de Trabalho\Docker\.venv\Scripts\python.exe"
RUN=r"C:\Users\AlissonGonçalvesRodr\OneDrive - AMEnergia\Área de Trabalho\Docker\ressarcimento_system\ia\OCR_claro\_run_claro.py"
LINK=os.path.join(os.path.dirname(os.path.abspath(__file__)),"claro_link_od.py")
RC=r"C:\Users\ALISSO~1\.rclone_tool\rclone.exe"; CFG=r"C:\Users\ALISSO~1\.rclone_tool\rclone.conf"
HUNT_UCS="22460632,21575763,421106662,2000339670,414444347,413694945,6408052,44741113,44906910,48223265,47818478,47815347,47176913,37387464,20692979,40432544024321,360318905962"
ENV=dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8", CLARO_HUNT_UCS=HUNT_UCS, CLARO_HUNT_OUT=r"C:\claro_bf\hunt_hits.tsv")

def log(m):
    line=f"[{time.strftime('%d/%m %H:%M:%S')}][w{TAG}] {m}"
    print(line,flush=True)
    with open(LOG,"a",encoding="utf-8") as f: f.write(line+"\n")

def seq_of(name):
    m=re.search(r"_(\d+)\.zip$",name); return m.group(1) if m else name.replace(".zip","")

def run(cmd,timeout):
    # 01/12/2026: no Windows o subprocess.run(timeout=) mata só o lançador do venv; o python real e os workers do
    # ProcessPool seguem segurando o pipe e o communicate() fica preso para sempre (lote 0003118711 travou 18 h).
    # Agora, ao estourar, mata a árvore inteira (taskkill /T /F) e devolve TimeoutExpired.
    # 21/12/2026: stdin=DEVNULL OBRIGATÓRIO. O consumidor roda destacado (Start-Process/background) → stdin inválida.
    # Herdada pelo _run_claro, o multiprocessing spawn dos workers no Windows PENDURA (0 workers, 0% CPU, nunca extrai).
    # Rodar _run_claro direto do terminal funciona porque lá a stdin é válida; aqui DEVNULL dá um handle válido.
    p=subprocess.Popen(cmd,env=ENV,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding="utf-8",errors="replace")
    try:
        out,err=p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        subprocess.run(["taskkill","/T","/F","/PID",str(p.pid)],capture_output=True)
        try: p.communicate(timeout=60)
        except Exception: pass
        raise
    return subprocess.CompletedProcess(cmd,p.returncode,out,err)

def pid_vivo(pid):
    import ctypes
    k=ctypes.windll.kernel32; h=k.OpenProcess(0x1000,False,pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h: return False
    code=ctypes.c_ulong(); ok=k.GetExitCodeProcess(h,ctypes.byref(code)); k.CloseHandle(h)
    return bool(ok) and code.value==259  # STILL_ACTIVE

def reclaim_stale():
    # devolve para .rdy só os .busy cujo dono (pid no sufixo) não está mais vivo.
    # 01/12/2026: antes era por idade (>40 min), mas o rename mantém a data antiga do .rdy — ao subirem juntos, um
    # consumidor devolvia o lote recém-pego pelo outro e os dois processavam o mesmo zip
    for b in glob.glob(os.path.join(ROOT,"*.busy_*")):
        try:
            if not pid_vivo(int(b.rsplit("_",1)[1])):
                os.rename(b,re.sub(r"\.busy_\d+$","",b))
        except: pass

def process(zippath, busy):
    name=os.path.basename(zippath); seq=seq_of(name); ex=os.path.join(EXD,seq)
    donemark=os.path.join(DONE,seq)
    if os.path.exists(donemark):
        for x in (zippath, busy):
            if os.path.exists(x): os.remove(x)
        return
    try: esp=int(open(busy).read().strip())
    except: esp=-1
    real=os.path.getsize(zippath) if os.path.exists(zippath) else -1
    if esp>=0 and real!=esp:
        log(f"{name}: TAMANHO div (rdy={esp} disco={real}) -> devolve");
        try: os.rename(busy, zippath+".rdy")
        except: pass
        return
    if os.path.exists(ex): shutil.rmtree(ex,ignore_errors=True)
    os.makedirs(ex,exist_ok=True)
    try:
        with zipfile.ZipFile(zippath) as zf:
            if zf.testzip() is not None: raise Exception("testzip falhou")
            npdf=len([n for n in zf.namelist() if n.lower().endswith(".pdf")])
            zf.extractall(ex)
    except Exception as e:
        log(f"{name}: UNZIP ERRO {str(e)[:80]} -> failed");
        try: shutil.move(zippath,os.path.join(FAILED,name))
        except: pass
        if os.path.exists(busy): os.remove(busy)
        open(donemark+".FAIL","w").write("unzip"); shutil.rmtree(ex,ignore_errors=True); return
    tops=glob.glob(os.path.join(ex,"*.pdf")); alvo=ex
    if not tops:
        for d in [d for d in glob.glob(os.path.join(ex,"*")) if os.path.isdir(d)]:
            if glob.glob(os.path.join(d,"*.pdf")): alvo=d; break
    ins=-1
    try:
        r=run([PY,RUN,"--dir",alvo,"--workers",WORKERS],timeout=28800)  # 8 h (lotes de 12 mil PDFs)
        m=re.search(r"inseridas:\s*(\d+)",r.stdout or ""); ins=int(m.group(1)) if m else -1
        rep=re.search(r"processadas:\s*(\d+).*?erros:\s*(\d+)",r.stdout or "")
        extra=f" repetidas={max(0,int(rep.group(1))-ins)} erros={rep.group(2)}" if rep and ins>=0 else ""
        log(f"{name}: extraiu pdfs={npdf} inseridas={ins}{extra}")
        for ln in (r.stdout or "").splitlines():
            if "lote perdido" in ln or "worker morreu" in ln: log(f"{name}: EXTRATOR erro {ln.strip()[:160]}")
        if ins<0:
            open(os.path.join(ROOT,f"extrator_{seq}.log"),"w",encoding="utf-8").write(
                f"rc={r.returncode}\n--- stdout ---\n{(r.stdout or '')[-6000:]}\n--- stderr ---\n{(r.stderr or '')[-6000:]}")
    except Exception as e:
        log(f"{name}: EXTRATOR erro/timeout {str(e)[-80:]}")
        open(os.path.join(ROOT,f"extrator_{seq}.log"),"w",encoding="utf-8").write(f"excecao: {e!r}")
    # 30/11/2026: extrator sem o resumo "inseridas:" (caiu/estourou o tempo) — o lote NÃO vai para done/: zip vai para
    # failed/ com .FAIL (antes marcava done e apagava o zip, e o lote 0003095908 sumiu sem nenhuma fatura no banco)
    if ins<0 and npdf>0:
        log(f"{name}: extrator sem resultado -> failed (ver extrator_{seq}.log)")
        try: shutil.move(zippath,os.path.join(FAILED,name))
        except: pass
        if os.path.exists(busy): os.remove(busy)
        open(donemark+".FAIL","w").write("extrator sem resultado"); shutil.rmtree(ex,ignore_errors=True); return
    nomes={os.path.basename(f) for f in glob.glob(os.path.join(alvo,"*.pdf"))}
    mapa=os.path.join(ROOT,f"mapa_sp_{seq}.txt")
    problema=enviar(name,alvo,f"gdrive:Faturas/sp_{seq}",mapa,nomes)
    if not problema and len(nomes)<npdf: problema=f"zip com {npdf} PDFs, só {len(nomes)} na pasta processada"
    if os.path.exists(mapa):  # mesmo incompleto, grava o link do que já está no Drive
        problema=gravar_links(name,mapa) or problema
    shutil.rmtree(ex,ignore_errors=True)
    if problema:
        # o zip NUNCA é apagado sem o lote inteiro no Drive e com os links gravados
        log(f"{name}: UPLOAD erro -> failed, zip guardado ({problema})")
        try: shutil.move(zippath,os.path.join(FAILED,name))
        except Exception as e: log(f"{name}: não consegui mover o zip: {str(e)[:80]}")
        if os.path.exists(busy): os.remove(busy)
        open(donemark+".FAIL","w",encoding="utf-8").write(problema)
        return
    for x in (zippath, busy, mapa):
        if os.path.exists(x):
            try: os.remove(x)
            except: pass
    if os.path.exists(donemark+".FAIL"): os.remove(donemark+".FAIL")
    open(donemark,"w").write(f"pdfs={npdf} inseridas={ins}")

ESPERAS=(0,60,300)  # segundos antes de cada tentativa

def enviar(name, alvo, dest, mapa, nomes):
    """Copia para o Drive e CONFERE pela listagem. Devolve "" se todos os PDFs estão lá, senão o motivo."""
    # 22/12/2026: antes o código de saída do rclone era ignorado; envio que falhava virava done e o zip era apagado
    motivo=""
    for n,espera in enumerate(ESPERAS,1):
        time.sleep(espera)
        try:
            r=run([RC,"--config",CFG,"copy",alvo,dest,"--transfers","16","--checkers","16","--retries","5","--low-level-retries","10"],timeout=14400)
            l=run([RC,"--config",CFG,"lsf","-R","--files-only","--format","ip","--separator","|","--no-traverse",dest],timeout=7200)
            if l.returncode!=0:
                motivo=f"listagem do Drive falhou rc={l.returncode}: {(l.stderr or '').strip()[-120:]}"
            else:
                no_drive={os.path.basename(x.split("|",1)[1]) for x in l.stdout.splitlines() if "|" in x}
                open(mapa,"w",encoding="utf-8").write(l.stdout)
                faltam=nomes-no_drive
                if not faltam and r.returncode==0: return ""
                motivo=f"faltam {len(faltam)} de {len(nomes)} no Drive, rclone rc={r.returncode}: {(r.stderr or '').strip()[-120:]}"
        except Exception as e:
            motivo=f"erro/timeout {str(e)[:120]}"
        log(f"{name}: UPLOAD erro (tentativa {n}/{len(ESPERAS)}) {motivo}")
    return motivo

def gravar_links(name, mapa):
    motivo=""
    for n,espera in enumerate(ESPERAS,1):
        time.sleep(espera)
        try:
            rl=run([PY,LINK,mapa,"--apply"],timeout=7200)
            mm=re.search(r"\[UPDATE\] afetadas:\s*(\d+)",rl.stdout or "")
            if rl.returncode==0 and mm:
                log(f"{name}: links aplicados={mm.group(1)}"); return ""
            motivo=f"gravação dos links falhou rc={rl.returncode}: {(rl.stderr or '').strip()[-120:]}"
        except Exception as e:
            motivo=f"links: {str(e)[:120]}"
        log(f"{name}: LINK erro (tentativa {n}/{len(ESPERAS)}) {motivo}")
    return motivo

def main():
    log(f"==== CONSUMER_v2 start (workers={WORKERS}) ====")
    reclaim_stale()
    idle=0
    while True:
        if os.path.exists(os.path.join(ROOT,"STOP2")): log("STOP2 -> saindo"); break
        rdys=sorted(glob.glob(os.path.join(ROOT,"*.zip.rdy")))
        alldone=os.path.exists(os.path.join(ROOT,"ALLDONE"))
        zips=glob.glob(os.path.join(ROOT,"*.zip"))
        if not rdys:
            time.sleep(4); continue
        claimed=None
        for rdy in rdys:
            busy=re.sub(r"\.rdy$","",rdy)+".rdy.busy_"+TAG  # <zip>.rdy.busy_<pid>
            try:
                os.rename(rdy, busy); claimed=(rdy[:-4], busy); break
            except Exception:
                continue
        if not claimed:
            time.sleep(2); continue
        zippath, busy = claimed
        if not os.path.exists(zippath):
            try: os.remove(busy)
            except: pass
            continue
        try:
            process(zippath, busy)
        except Exception as e:
            log(f"{os.path.basename(zippath)}: EXCECAO {str(e)[:120]}")
            time.sleep(2)
    log(f"==== CONSUMER_v2 fim (w{TAG}) ====")

if __name__=="__main__": main()
