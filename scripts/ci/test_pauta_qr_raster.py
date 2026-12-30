"""Validate the real A3 renderer raster without any pupil data or external service."""
import json
import pathlib
import re
import subprocess
import sys
import tempfile

DPI = 300
SCALE = DPI / 72
WIDTH, HEIGHT = 1190.55, 841.89
QR_SIZE, QR_X, QR_Y = 144, WIDTH - 24 - 144, 58

def pgm(path):
    with path.open("rb") as f:
        assert f.readline().strip() == b"P5"
        def tokens():
            while True:
                line = f.readline()
                if not line.startswith(b"#"):
                    return line.split()
        w, h = map(int,tokens())
        assert tokens() == [b"255"]
        data = f.read()
        assert len(data) == w*h
    return w,h,data

def validate(pdf):
    matrix = json.loads(pdf.with_suffix(".qr.json").read_text())
    expected_url = pdf.with_suffix(".url.txt").read_text()
    n = len(matrix)
    q = 4
    cell = QR_SIZE / (n + 2*q)
    extracted = subprocess.check_output(["pdftotext","-layout",str(pdf),"-"],text=True)
    pages = [page for page in extracted.split("\f") if page.strip()]
    assert 4 <= len(pages) <= 6, (pdf, len(pages))
    with tempfile.TemporaryDirectory() as tmp:
        for i, text in enumerate(pages,1):
            for label in ("REPÚBLICA DE ANGOLA", "MINISTÉRIO DA EDUCAÇÃO", "ESCOLA DE DEMONSTRAÇÃO - QA", "Validar pauta", f"Página {i} de {len(pages)}"):
                assert label in text, (pdf.name,i,label)
            if pdf.stem == "parcial":
                assert "Pauta com pendências" in text, (pdf.name,i)
            prefix = pathlib.Path(tmp)/"sheet"
            subprocess.run(["pdftoppm","-f",str(i),"-l",str(i),"-singlefile","-r",str(DPI),"-gray",str(pdf),str(prefix)],check=True)
            w,h,data = pgm(prefix.with_suffix(".pgm"))
            def pixel(x,y):
                return data[int((HEIGHT-y)*SCALE)*w+int(x*SCALE)]
            # Compare every module including the quiet zone, not merely presence/placement.
            for row in range(n+2*q):
                for col in range(n+2*q):
                    expected = q <= row < n+q and q <= col < n+q and matrix[row-q][col-q]
                    actual = pixel(QR_X+(col+.5)*cell,QR_Y+QR_SIZE-(row+.5)*cell) < 128
                    assert actual == bool(expected), (pdf.name,i,row,col)
            # The row above the QR has a 6pt quiet separation from the grid.
            # No grid lines may appear in this lane (text/signatures stay left).
            assert all(pixel(QR_X+x+.5,QR_Y+QR_SIZE+3)>240 for x in range(QR_SIZE)), (pdf.name,i,"grid overlap")
            # Canonical fixture logo is present above the heading on every sheet.
            assert any(pixel(WIDTH/2+x,HEIGHT-60+y)<220 for x in range(-15,16,5) for y in range(-10,11,5)), (pdf.name,i,"logo")
            # Decode the whole page with ZBar, not merely compare expected modules.
            # Exact dummy URL, no navigation or external request.
            for dpi in (300,150,100):
                if dpi != DPI:
                    subprocess.run(["pdftoppm","-f",str(i),"-l",str(i),"-singlefile","-r",str(dpi),"-gray",str(pdf),str(prefix)],check=True)
                decoded = subprocess.check_output(["zbarimg","--quiet","--raw",str(prefix.with_suffix(".pgm"))],text=True,stderr=subprocess.DEVNULL).strip()
                assert decoded == expected_url, (pdf.name,i,dpi,decoded)
            print(f"{pdf.name} folha {i}: {(n+2*q)**2} módulos exactos, QR descodificado 300/150/100 dpi, logo, cabeçalho e rodapé; sem sobreposição")
    pupils=re.findall(r"Aluno Fictício\s+(\d{2})",extracted)
    assert sorted(pupils)==[f"{i:02d}" for i in range(1,61)], (pdf.name,pupils)

if __name__ == "__main__":
    for name in ("trimestral","parcial","anual"):
        validate(pathlib.Path(sys.argv[1])/(name+".pdf"))
