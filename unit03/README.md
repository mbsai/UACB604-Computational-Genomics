# Unit 3 · Linux and R for genomics

**Syllabus:** introduction to Linux and basic file-handling commands; running jobs, processing and installation of genomic packages; introduction to R and commonly used packages for genomic analysis.

Five lectures of 45–50 minutes. Lectures 3.1–3.3 include a **practice terminal** that runs in the browser (nothing to install): real files, real commands, scored missions.

| Lecture | Title | Maths hook | Interactive / game | Notebook |
|---|---|---|---|---|
| 3.1 | The command line: files as a tree | Rooted trees (n − 1 edges, unique paths), wildcards as sets | Renaming race, path resolver, "where do I end up?" game, practice terminal, 8 project missions, wildcard matcher and game, exit quiz | Shell: build a project folder, download φX174, reads and the E. coli annotation, navigate and tidy |
| 3.2 | Text is data: pipes and filters | Function composition, frequency tables, n log n sorting | Live pipeline stages on the real E. coli annotation, live grep, uniq demo, "predict the output" game, 7 genome missions, exit quiz | Shell: feature counts, gene lengths, lac operon, prfB, read counts and the @ trap, the FASTA line-break trap |
| 3.3 | Running jobs and installing software | Octal permissions, Boolean logic, Amdahl's law, DAGs and topological order | Permission switches and game, 7 script missions, exit-code switches, Amdahl slider, dependency-order game, PATH toggle, exit quiz | Shell + Python: apt install samtools/seqtk, a script with chmod and a loop, a background job, measured speed-up, topological sort |
| 3.4 | R for genomics: vectors all the way down | Element-wise operations and recycling, type promotion, indicator functions, mean vs median | Recycling visualiser, type game, indexing playground, indexing game, exit quiz | R: E. coli gene table, indexing, the prfB frameshift gene, summaries, ggplot2 |
| 3.5 | Bioconductor: genomes as strings and intervals | Interval algebra (overlap, union, gaps, coverage), query cost | Overlap sliders, reduce/gaps/coverage explorer, interval game, "which package?" game, exit quiz | R: Biostrings on φX174 and reads, GenomicRanges on the E. coli genome, the airway SummarizedExperiment |

**Data used** (all real, public): E. coli K-12 MG1655 annotation (NCBI GCF_000005845.2), phage φX174 (NCBI NC_001422.1), MiSeq run SRR41113426 (ENA), the airway RNA-seq study PRJNA229998 (Bioconductor `airway`).

**Reading**
- Buffalo, *Bioinformatics Data Skills*: ch. 2–4, 7 and 12
- Wickham et al., *R for Data Science*: ch. 1–4
- Akalin, *Computational Genomics with R*: ch. 2 and 6
