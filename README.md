<p align="center">
  <img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/citysmith_icon.png" alt="CitySmith logo: a small city model standing on a blacksmith's anvil" width="140">
</p>

# CitySmith

[![tests](https://github.com/banecronotse/CitySmith/actions/workflows/tests.yml/badge.svg)](https://github.com/banecronotse/CitySmith/actions/workflows/tests.yml)
[![PyPI](https://img.shields.io/pypi/v/citysmith.svg)](https://pypi.org/project/citysmith/)

A blacksmith for CityGML. CitySmith is a command line toolkit for 3D city
models in **CityGML 2.0**. It takes the buildings in a CityGML file and
reshapes them: deriving lower levels of detail, filling in missing
semantics, checking the file against the CityGML standard and its geometry,
combining and cutting files, and converting to CityJSON. The input file is
never changed; every result is written to a new file.

Seven commands: `inspect` reports what a file contains and what CitySmith
can do with it, `crop` extracts a named subset of buildings out of a larger
file, `merge` combines several files into one, `lod` derives lower levels of
detail (LOD1 and LOD0 from either LOD2 or LOD3 data, a clean LOD2 from
LOD3), `semantics` fills in missing ids and semantic attributes, `convert`
exports to CityJSON, and `validate` checks the file against the official
CityGML 2.0 XML schemas and its geometry, natively or through the
CityDoctor2 bridge.

> Status: early development. All seven commands work end to end and are
> tested, and every file CitySmith writes is checked against the official
> CityGML 2.0 schemas in its test suite. See the
> [Roadmap](https://github.com/banecronotse/CitySmith/blob/main/docs/DESIGN.md#roadmap) for what's planned next.

## Example output

### lod

The same real building (`tests/lod/CS1_lod3.gml`, a CityGRID-style export with a
Building and a BuildingPart) derived from LOD3 down to LOD0 with `citysmith lod`:

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/capability_lod.png" alt="LOD3 source model with windows and roof detail, next to the derived LOD2 shell with windows removed, the derived LOD1 block model, and the derived LOD0 flattened footprint" width="100%">

Every file shown is in `tests/`, reproducible with
`citysmith lod tests/lod/CS1_lod3.gml --levels 0,1,2`. This building is a real
export from CityGRID®, UVM Systems GmbH's software (see
[Which export style is my data?](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#which-export-style-is-my-data) in the methodology).

### semantics

A building from a real LOD3 delivery, where balconies and chimneys arrived as
unlabelled `BuildingInstallation` geometry. After `citysmith semantics` each
one carries a `function` code (1000 balcony, 1030 chimney), a `type`
attribute and a readable `gml:id`:

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/capability_semantics.png" alt="The same building before and after citysmith semantics: before, balcony and chimney are plain grey geometry; after, the balcony is classified green and the chimney purple" width="100%">

**How it decides.** The source data gives no label, so CitySmith reads the
geometry. Each installation goes through four checks in a fixed order, and
the first check that gives an answer decides:

1. **Floor test.** An installation with an `OuterFloorSurface` is a balcony.
2. **Eave test.** Otherwise its mid-height is compared with the eave, the
   lowest point of its own building's main roof. Below the eave means
   balcony, above it means chimney candidate.
3. **Shape test.** If no eave can be found, a box of roof and wall surfaces
   is a chimney candidate.
4. **Size and roof window test.** A chimney candidate wider than 3 m is not
   called a chimney; on real data these were mostly cornices, parapet strips
   and dormers. Neither is one that holds a roof window of the building,
   which is that window's frame.

Anything still undecided stays unknown and is listed by id in the report.
Geometry is never changed. The figure runs CitySmith's own functions on a
real building:

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/capability_semantics_method.png" alt="East elevation of a real LOD3 building with the eave drawn as a dashed line: balconies below it are green, six small roof structures above it are purple chimneys, a 21 m wide cornice above it is hatched grey and left unknown; a panel on the right lists the floor, eave, shape and size tests" width="100%">

On 505 LOD3 buildings from Belgrade (2,937 installations) this gives 680
balconies, 1,618 chimneys and 639 unknown. The limits are listed in
[METHODOLOGY](docs/METHODOLOGY.md#semantic-enrichment).

What changes in the file, shown on the test fixture `tests/semantics/CS1_lod3.gml`:

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/capability_semantics_xml.png" alt="XML of a BuildingInstallation before and after: ids, a type attribute, the function code and an lod3Geometry aggregate are added" width="100%">

### crop and merge

32 buildings from the official Hamburg LOD3 data (tile 6424), split into two
files with `citysmith crop`, joined again with `citysmith merge`, then cut down
to one block with `citysmith crop --ids-file`:

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/capability_crop_merge.png" alt="Two delivery files in blue and orange, the merged model, and an 11-building block cropped out of it" width="100%">

### validate

The same 32 Hamburg buildings checked with `citysmith validate`: the schema
check passes, and CityDoctor2 reports per building what it found:

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/capability_validate.png" alt="The Hamburg buildings coloured by validation result: green for no findings, amber for the semantic rule SE_BS_UNFRAGMENTED only, red for geometry errors, next to the console output" width="100%">

Hamburg data: Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und
Vermessung (LGV), licence [dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0).

## Why

Detailed 3D city models in CityGML (LOD2 and, more and more, LOD3) are
increasingly available, but many uses need something simpler or more
complete than what was delivered: a lower level of
detail for simulation or visualisation, missing ids and attributes, a
smaller area, several deliveries combined, or a check that the file is
valid before handing it on. Format tools such as citygml-tools convert and
filter CityGML, but they do not derive lower levels of detail from the
real geometry of a detailed model or complete its semantics. CitySmith does
that, from the data you already have, without inventing detail that isn't
there. See [Related work](https://github.com/banecronotse/CitySmith/blob/main/docs/RELATED_WORK.md) for how it compares with
the closest tools.

## Capabilities

| Area | What it does | Status |
| --- | --- | --- |
| `inspect` | Read-only preflight: file facts (CityGML version, CRS, extent, object types, textures, attributes, extensions), what each capability can do with each building, and for several files a merge preflight; no output written | done |
| `crop` | Extract a named subset of buildings by `gml:id` out of a larger file | done |
| `merge` | Combine several CityGML files into one: CRS check, duplicate and id clash handling, texture paths kept valid | done |
| `lod` | Derive and embed lower LODs: LOD1 block and LOD0 footprint from LOD3 or LOD2 data, a clean LOD2 shell from LOD3 | done |
| `semantics` | Fill missing ids, `function`, `type` attributes and `lod3Geometry` aggregates per a rulebook (needs LOD3) | easy tier done |
| `convert` | Emit CityJSON 1.1 (validated through cjio, upgrades cleanly to 2.0) | done |
| `validate` | Built-in check against the official CityGML 2.0 XML schemas, native watertightness report, plus a bridge to the CityDoctor2 external validator | done |

## Scope

CitySmith is deliberately narrow. It works on:

- **CityGML 2.0**, the **Building module only** (`bldg:Building`,
  `bldg:BuildingPart`). CityGML also defines separate modules for bridges,
  tunnels, transportation, vegetation, water bodies, land use, city furniture
  and terrain relief; none of those are processed. A Bridge or Vegetation
  feature in the input passes through unchanged (`inspect` counts it,
  `validate` checks it, `merge` and `crop` carry it along). CityGML 1.0 and
  3.0 are not supported; if you need CityGML 3.0, run
  [citygml-tools](https://github.com/citygml4j/citygml-tools)' `upgrade`
  on CitySmith's output.
- **Downgrading only**: LOD3 to LOD0/1/2, or LOD2 to LOD0/1 when there's no
  LOD3 present. There is no LOD4 (interiors), and no path that upgrades a
  lower LOD into a higher one, see [Which LOD is my
  data?](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#which-lod-is-my-data) in the methodology.
- **Semantic enrichment, easy tier only**: ids, `function` codes, `type`
  attributes, `lod3Geometry` aggregation, and specifically balcony/chimney
  classification for `BuildingInstallation`. The hard tier (restructuring
  `BuildingPart`-modelled balconies, face reclassification by orientation) is
  not implemented yet, see the [Roadmap](https://github.com/banecronotse/CitySmith/blob/main/docs/DESIGN.md#roadmap).

And explicitly does **not** touch:

- **Appearances, materials or textures.** Real photogrammetric exports often
  carry image textures with tens of thousands of texture coordinates per
  file. CitySmith does not create, edit or convert them. Existing LOD3
  textures survive unchanged, because LOD3 geometry and ids are never
  modified. The lower LODs CitySmith generates get new ids, so they carry no
  textures, and CityJSON export drops textures and materials entirely. If
  you need textured lower LODs, this tool does not produce them. Three
  commands only keep texture references consistent or report on them:
  `inspect` lists themes, image files and their size; `crop` removes texture
  references to geometry it cut away; `merge` updates them when it renames
  clashing ids and rewrites relative image paths so they still resolve from
  the output folder (the images themselves are not copied).
- **Multiple coordinate reference systems in one file.** CitySmith assumes,
  per SIG3D Part 2 section 2.2's own recommendation, that `srsName` is
  declared once at the document level and inherited by every geometry; new
  geometry it generates relies on that inheritance rather than setting its
  own `srsName`. A file that legally but unusually declares different
  `srsName` values per polygon is not specially handled.
- **Buildings that are secretly several buildings.** See the honest note in
  [LOD1: how the block height is chosen](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#lod1-how-the-block-height-is-chosen)
  in the methodology.


## Install

```bash
pip install citysmith
```

Python 3.10 or newer; the only dependency is `lxml`. Update later with
`pip install -U citysmith`.

To work on the code itself, install from a clone instead:

```bash
git clone https://github.com/banecronotse/CitySmith.git
cd CitySmith
pip install -e ".[dev]"
```

If the bare `citysmith` command isn't found afterward, your Python scripts
directory isn't on PATH yet. Either add it, or run everything as
`python -m citysmith.cli ...` instead, which always works regardless of PATH
(every example below uses the bare form for brevity, but both are equivalent).

## Usage

```bash
# Check what's actually in a file before running anything on it
citysmith inspect unfamiliar_city_model.gml
citysmith inspect unfamiliar_city_model.gml --schema   # plus a schema check

# Compare files before merging them: same CRS? ids in both? overlapping extents?
citysmith inspect part_a.gml part_b.gml

# Cut a small area out of a larger dataset by naming the buildings you want
citysmith crop citywide.gml --ids BLDG_001,BLDG_002,BLDG_003 -o area.gml
citysmith crop citywide.gml --ids-file wanted_ids.txt -o area.gml

# Combine a dataset delivered in parts into one file (same CRS required)
citysmith merge part_a.gml part_b.gml -o area.gml --report merge.json

# Derive lower LODs and embed them next to the source
citysmith lod city_lod3.gml --levels 0,1,2          # complete multi-LOD file
citysmith lod city_lod3.gml --levels 2              # just LOD2 (default)
citysmith lod city_lod3.gml --levels 2 --lower-only # LOD2-only file (strip the LOD3 source)

# LOD2 source data: LOD2 has nothing to derive (it's not LOD3), but LOD1/LOD0 work directly
citysmith lod city_lod2.gml --levels 0,1 --lower-only

# Fill in missing semantics (ids, function, type, aggregate geometry); needs an LOD3 source
citysmith semantics city_lod3.gml -o city_sem.gml --report sem.json

# Export to CityJSON 1.1
citysmith convert city_multiLOD.gml -o city.city.json

# Check the XML against the official CityGML 2.0 schemas (built in, offline, no Java)
citysmith validate city_lod3.gml --schema-only

# Schema check, then CityDoctor2 (needs a separate download, see docs/METHODOLOGY.md)
citysmith validate city_lod3.gml --citydoctor-home /path/to/CityDoctorValidation-3.18.3

# ...and optionally render a human-readable PDF report alongside the XML one
citysmith validate city_lod3.gml --pdf city_report.pdf
```

Python API:

```python
import citysmith
from citysmith.semantics import enhance_semantics
from citysmith.cityjson import convert

mr = citysmith.merge(["part_a.gml", "part_b.gml"], "area.gml")
print(mr.duplicate_ids_skipped, mr.possible_duplicates)

insp = citysmith.inspect("unfamiliar_city_model.gml")
print(insp.source_lod3, insp.source_lod2, insp.source_unclassified)
print(insp.file.citygml_version, insp.file.srs_names)

sr = citysmith.validate_schema("out.gml")   # official CityGML 2.0 schemas, offline
print(sr.valid, sr.error_count, sr.messages[:3])

report = citysmith.enhance("city_lod3.gml", "out.gml", levels=(0, 1, 2), keep_source=True)
print(report.quality_buckets)          # LOD2 watertightness breakdown
enhance_semantics("city_lod3.gml", "city_sem.gml")
convert("out.gml", "city.city.json")
vr = citysmith.validate_citydoctor("out.gml", citydoctor_home="/path/to/CityDoctorValidation",
                                   pdf_path="out_report.pdf")
print(vr.error_counts, vr.pdf_report_path)
```

## Interoperability

- CityGML 2.0 in and out. Namespaces, prefixes and generic attributes preserved.
- Output checked against the official CityGML 2.0 XML schemas (in the test
  suite for every command, and on demand with `validate --schema-only`).
- Each LOD is self-contained (no fragile cross-LOD XLinks), which is friendlier
  to third-party readers.
- Reproducible ids for clean diffs and CI.
- Pure Python plus `lxml`; runs the same on Windows, macOS and Linux.

## View a model in 3D (experimental)

[CitySmith Studio](https://github.com/banecronotse/CitySmith/tree/main/studio),
contributed by [Adem Koçdoğan](https://github.com/admkcdn), is an optional
browser viewer in the source checkout. Open a CityGML or CityJSON file,
select buildings and switch between the levels of detail already in the
file. Studio reads files locally, needs Node.js and is not part of the
`pip` package. It is experimental: files up to 100 MiB, Building and
BuildingPart geometry only. See
[studio/README.md](https://github.com/banecronotse/CitySmith/blob/main/studio/README.md)
for how to run it.

## Development

```bash
pip install -e ".[dev]"
pytest
```

The tests run on every push on Python 3.10 to 3.13. Notes for contributors,
human or automated, are in [AGENTS.md](AGENTS.md).

## Methodology

How each command works on the data is described step by step in
[docs/METHODOLOGY.md](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md):

- [Which LOD is my data?](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#which-lod-is-my-data)
- [Which export style is my data?](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#which-export-style-is-my-data)
- [LOD3 to LOD2](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#lod3-to-lod2)
- [LOD1: how the block height is chosen](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#lod1-how-the-block-height-is-chosen)
- [LOD0: the footprint](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#lod0-the-footprint)
- [Semantic enrichment](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#semantic-enrichment)
- [Watertightness: measured reality, not assumption](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#watertightness-measured-reality-not-assumption)
- [Validation: XML schema check](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#validation-xml-schema-check)
- [Validation: bridging to CityDoctor2](https://github.com/banecronotse/CitySmith/blob/main/docs/METHODOLOGY.md#validation-bridging-to-citydoctor2)

## Funding

CitySmith was developed within
[CIRC-BOOST](https://circboostproject.eu/) (Boosting the uptake of circular
integrated solutions in construction value chains), a Horizon Europe
project, grant agreement No
[101082068](https://cordis.europa.eu/project/id/101082068).

<img src="https://raw.githubusercontent.com/banecronotse/CitySmith/main/docs/images/eu_cofunded.png" alt="EU emblem with the statement: Co-funded by the European Union" height="60">

Co-funded by the European Union. Views and opinions expressed are however
those of the author(s) only and do not necessarily reflect those of the
European Union or the granting authority. Neither the European Union nor the
granting authority can be held responsible for them.

## License

MIT. See [`LICENSE`](https://github.com/banecronotse/CitySmith/blob/main/LICENSE).
