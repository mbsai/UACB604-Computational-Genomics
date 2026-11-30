"""Build assets/data/unit3_files.js: real files for the in-browser terminal (Unit 3).

    python3 assets/data/build_unit3_data.py <folder with ecoli.gff.gz, phix.fa, r1.fq.gz, r2.fq.gz>

Sources (downloaded 30 Nov 2026):
  ecoli.gff.gz  NCBI RefSeq GCF_000005845.2 (E. coli K-12 MG1655) genomic.gff.gz
  phix.fa       NCBI nuccore NC_001422.1 (FASTA)
  r1/r2.fq.gz   ENA SRR41113426_1/_2.fastq.gz (MiSeq, phiX174)
The GFF keeps all 9,523 features and all 8 columns; column 9 is shortened to
ID, Name and gene_biotype so the file stays small.
"""
import sys, gzip, json, re, pathlib
src = pathlib.Path(sys.argv[1])
out = pathlib.Path(__file__).resolve().parent / "unit3_files.js"

def attrs(a):
    keep = []
    for k in ("ID", "Name", "gene_biotype"):
        m = re.search(r"(?:^|;)" + k + r"=([^;]+)", a)
        if m: keep.append(f"{k}={m.group(1)}")
    return ";".join(keep)

gff = []
for line in gzip.open(src / "ecoli.gff.gz", "rt"):
    if line.startswith("##sequence-region") or line.startswith("##gff-version"):
        gff.append(line.rstrip("\n")); continue
    if line.startswith("#"): continue
    f = line.rstrip("\n").split("\t")
    f[8] = attrs(f[8]); gff.append("\t".join(f))

def fq(name, n=50):
    lines = gzip.open(src / name, "rt").read().splitlines()[: 4 * n]
    return "\n".join(lines) + "\n"

files = {
    "data/phiX174.fasta": (src / "phix.fa").read_text(),
    "data/reads/SRR41113426_1.fastq": fq("r1.fq.gz"),
    "data/reads/SRR41113426_2.fastq": fq("r2.fq.gz"),
    "data/ecoli_mg1655.gff": "\n".join(gff) + "\n",
}
out.write_text("/* Real files for the Unit 3 in-browser terminal. Built by build_unit3_data.py */\n"
               "window.U3FILES = " + json.dumps(files) + ";\n")
print(out, f"{out.stat().st_size/1024:.0f} kB", {k: v.count("\n") for k, v in files.items()})
