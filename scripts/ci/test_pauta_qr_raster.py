"""Validate the real A4/A3 renderer raster without pupil data or external services."""
import json
import pathlib
import re
import subprocess
import sys
import tempfile

DPI = 300
SCALE = DPI / 72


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
    annual = pdf.stem == "anual"
    WIDTH, HEIGHT = (1190.55, 841.89) if annual else (841.89, 595.28)
    QR_SIZE = 144 if annual else 92
    QR_X, QR_Y = WIDTH - 24 - QR_SIZE, 58 if annual else HEIGHT - 10 - QR_SIZE
    matrix = json.loads(pdf.with_suffix(".qr.json").read_text())
    expected_url = pdf.with_suffix(".url.txt").read_text()
    n = len(matrix)
    q = 4
    cell = QR_SIZE / (n + 2*q)
    extracted = subprocess.check_output(["pdftotext","-layout",str(pdf),"-"],text=True)
    pages = [page for page in extracted.split("\f") if page.strip()]
    expected_pupils = 56 if pdf.stem.startswith("a4-") else 60
    if annual:
        assert 4 <= len(pages) <= 6, (pdf, len(pages))
    else:
        expected_pages = 1 if pdf.stem in ("a4-geral","a4-tecnico","a4-tecnico-parcial") else 2
        assert len(pages) == expected_pages, (pdf, len(pages))
        info = subprocess.check_output(["pdfinfo",str(pdf)],text=True)
        assert re.search(r"Page size:\s+841\.89 x 595\.28 pts", info), info

    with tempfile.TemporaryDirectory() as tmp:
        for i, text in enumerate(pages,1):
            for label in ("REPÚBLICA DE ANGOLA", "MINISTÉRIO DA EDUCAÇÃO", "ESCOLA DE DEMONSTRAÇÃO - QA", "Validar pauta", f"Página {i} de {len(pages)}"):
                assert label in text, (pdf.name,i,label)
            if pdf.stem in ("parcial","a4-tecnico-parcial","a4-nomes-longos"):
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
            # No table lines in the QR lane: below the code on A4, above on A3.
            gap_y = QR_Y+QR_SIZE+3 if annual else QR_Y-.5
            assert all(pixel(QR_X+x+.5,gap_y)>240 for x in range(QR_SIZE)), (pdf.name,i,"grid overlap")
            # Canonical fixture logo is present on each sheet (A4 upper left).
            logo_x, logo_y = (WIDTH/2,HEIGHT-60) if annual else (50,HEIGHT-32)
            assert any(pixel(logo_x+x,logo_y+y)<220 for x in range(-15,16,5) for y in range(-10,11,5)), (pdf.name,i,"logo")
            if not annual:
                # Enlarged logo uses free space in the side lane, not rows.
                assert any(pixel(50+x,HEIGHT-73+y)<220 for x in range(-15,16,5) for y in range(-2,3)), (pdf.name,i,"A4 logo still too small")
            if not annual:
                for phrase in ("Aponta a câmara","para consultar","as tuas notas."):
                    assert phrase in text, (pdf.name,i,"missing instruction",phrase)
                # Every report (including continuation) keeps the full signatures,
                # common footer, actual grade headings and no truncated MAC.
                for label in ("MAC","NPT","MT","Local e Data:", "O(A) Director(a) de Turma",
                              "O(A) Sub-director(a) Pedagógico(a)","O(A) Director(a) Geral","KLASSE"):
                    assert label in text, (pdf.name,i,label)
                assert "M…" not in text, (pdf.name,i,"truncated MAC")
                if "tecnico" in pdf.stem or pdf.stem=="a4-nomes-longos":
                    assert "NPP" in text, (pdf.name,i,"missing NPP")

            else:
                assert "Aponta a câmara" not in text, (pdf.name,i,"annual consultation must not be promised")
            # Decode the whole page with ZBar, not merely compare expected modules.
            # Exact dummy URL, no navigation or external request.
            for dpi in (300,150,100):
                if dpi != DPI:
                    subprocess.run(["pdftoppm","-f",str(i),"-l",str(i),"-singlefile","-r",str(dpi),"-gray",str(pdf),str(prefix)],check=True)
                decoded = subprocess.check_output(["zbarimg","--quiet","--raw",str(prefix.with_suffix(".pgm"))],text=True,stderr=subprocess.DEVNULL).strip()
                assert decoded == expected_url, (pdf.name,i,dpi,decoded)
            print(f"{pdf.name} folha {i}: {(n+2*q)**2} módulos exactos, QR descodificado 300/150/100 dpi, logo, cabeçalho e rodapé; sem sobreposição")
    pupils=re.findall(r"Aluno Fictício\s+(\d{2})",extracted)
    assert sorted(pupils)==[f"{i:02d}" for i in range(1,expected_pupils+1)], (pdf.name,pupils)
    if pdf.stem in ("a4-geral","a4-tecnico","a4-tecnico-parcial"):
        row_pattern = re.compile(r"^\s*\d+\s+Aluno Fictício\s+(\d{2}) - Nome Fictício para Simulação\s+16\s+M\s+(.+)$",re.M)
        rows = row_pattern.findall(extracted)
        assert len(rows) == 56, (pdf.name,"full names/rows",len(rows))
        for pupil, marks in rows:
            if pdf.stem == "a4-geral":
                expected = ["12","14","13"]*14+["-"]
            elif pdf.stem == "a4-tecnico-parcial" and pupil=="01":
                expected = ["12","11","P","-"]*11+["PENDENTE"]
            else:
                expected = ["12","11","14","13"]*11+["-"]
            assert marks.split() == expected, (pdf.name,pupil,marks)
    if pdf.stem == "a4-nomes-longos":
        assert extracted.count("que não pode ser ocultado nem cortado") == 56, (pdf.name,"long names truncated")


if __name__ == "__main__":
    for name in ("trimestral","parcial","anual","a4-geral","a4-tecnico","a4-tecnico-parcial","a4-nomes-longos"):
        validate(pathlib.Path(sys.argv[1])/(name+".pdf"))

