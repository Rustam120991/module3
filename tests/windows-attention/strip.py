import pathlib, re, sys

src = pathlib.Path(sys.argv[1]).read_text()
src = re.sub(r"\s+as\s+any\b", "", src)
src = re.sub(r"(\w+):\s*(?:string|boolean|any|number)(?:\[\])?(?=\s*[,\)=;{])", r"\1", src)
src = re.sub(r"(\)\s*):\s*(?:string|boolean|any|number)(?:\[\])?(?=\s*[,\)=;{])", r"\1", src)
pathlib.Path(sys.argv[2]).write_text(src)
print("stripped ->", sys.argv[2])
