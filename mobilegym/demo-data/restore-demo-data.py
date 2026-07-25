"""Restore MobileGym demo data from the split TAR archive without creating a merged archive."""
import glob, os, tarfile
here=os.path.dirname(os.path.abspath(__file__))
parts=sorted(glob.glob(os.path.join(here,"mobilegym-data-20260725.tar.[0-9][0-9][0-9]")))
if not parts: raise SystemExit("Archive parts not found. Run git lfs pull first.")
class Reader:
    def __init__(self,paths):
        self.paths=paths; self.i=0; self.f=open(paths[0],"rb")
    def readable(self): return True
    def read(self,n=-1):
        if n<0: n=1<<60
        out=[]
        while n and self.f:
            b=self.f.read(n)
            if b: out.append(b); n-=len(b); continue
            self.f.close(); self.i+=1
            self.f=open(self.paths[self.i],"rb") if self.i<len(self.paths) else None
        return b"".join(out)
    def close(self):
        if self.f: self.f.close()
r=Reader(parts)
try:
    with tarfile.open(fileobj=r,mode="r|") as archive:
        archive.extractall(os.path.dirname(here))
finally:
    r.close()
print("Restored mobilegym-data.")
