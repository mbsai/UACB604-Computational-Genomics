/* UACB-604 syllabus (AICB syllabus, June 2024 batch): one entry per unit.
 * Used by the course home page (syllabus table) and the teacher page (which units students can see).
 * Which units are visible is set by the course admin on the teacher page (stored in Firebase under /published).
 */
window.UACB_SYLLABUS = [
  { n: 1, title: 'Genomes, omics and where the data lives',
    topics: 'Introduction to computational genomics, transcriptomics, proteomics, epigenomics, metagenomics and applications; organization of genetic information in prokaryotic and eukaryotic cells; genome maps and structure; how genomic data is organized in public databases: NCBI GenBank, Expasy, EBI, Ensembl, UCSC, KEGG.' },
  { n: 2, title: 'Sequencing technologies, file formats and data retrieval',
    topics: 'First- and second-generation sequencing (Sanger, Illumina); long-read and linked-read sequencing (Nanopore, PacBio, TELL-Seq); sequence formats (FASTA, GenBank, EMBL, XML, Fastq, fast5); NCBI SRA, BioProject, accessions; data retrieval using wget, FTP, FileZilla and scripts.' },
  { n: 3, title: 'Linux and R for genomics',
    topics: 'Introduction to Linux and basic file-handling commands; running jobs, processing and installation of genomic packages; introduction to R and commonly used packages for genomic analysis.' },
  { n: 4, title: 'Analysis tools, computing and the wet lab',
    topics: 'Genome analysis packages (EMBOSS); workstation specifications, high-performance computing and servers; concepts in genomic and transcriptomic analysis with case studies; sample collection, DNA/RNA extraction, quantification and species identification.' },
  { n: 5, title: 'Coverage, k-mers and genome assembly',
    topics: 'Estimating sequencing coverage; short/long and paired-end reads; quality filtering; genome complexity assessment; Jellyfish and GenomeScope for k-mer histograms and heterozygosity; genome assembly concepts: contigs, scaffolds, draft/complete genomes; assembly algorithms (de Bruijn graph, OLC, hybrid).' },
  { n: 6, title: 'Assembly tools and linked reads',
    topics: 'Common assembly tools (ABySS, SOAPdenovo, Flye, Supernova); 10X linked-read sequencing and pre-processing of raw reads; barcode removal.' },
  { n: 7, title: 'Long-read analysis, hybrid assembly and quality',
    topics: 'Nanopore long-read analysis (Guppy base calling, Porechop adaptor removal); assembly with wtdbg, SMARTdenovo, Flye; de novo assembly with Supernova; hybrid assembly, gap closing and polishing; quality assessment (N50, BUSCO, coverage).' },
  { n: 8, title: 'Repeats, gene prediction and pathways',
    topics: 'Repeat annotation (RepeatMasker); de novo transcriptome assembly; coding gene set via MAKER; prediction of tRNA, rRNA and miRNA; metabolic pathway identification by KEGG.' },
  { n: 9, title: 'Functional annotation and phylogenetics',
    topics: 'Functional annotation by homology (BLAST/BLAT, COGs, Gene Ontology, InterProScan, PROSITE, Pfam); evolutionary analysis with homologs, paralogs and orthologs; gene family expansion/contraction; taxonomic classification (16S rDNA, ITS); phylogeny reconstruction (neighbour joining, maximum parsimony, maximum likelihood, RAxML).' },
  { n: 10, title: 'Epigenomics, transcriptomics and single-cell',
    topics: 'Epigenetics, ChIP-seq, transcriptome and microarrays; single-cell genomics (10X Chromium linked-reads, Illumina); application of multi-omics approaches in human health and disease (cancer, diabetes).' },
  { n: 11, title: 'Prokaryotic genomes',
    topics: 'Prokaryotic genome sequencing and assembly; draft and complete genomes; taxonomic identification; gene prediction and annotation (tRNA, rRNA, operon); phylogenetic, metabolic and comparative analysis.' },
  { n: 12, title: 'Microbiomes and metagenomics',
    topics: 'Microbiome and metagenome (human, organismal and environmental); sequencing and assembly of metagenomes; gene prediction, annotation, MAGs; taxonomic analysis using amplicon sequence variants and statistical analysis.' }
];
