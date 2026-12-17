"""Command-line interface for citysmith.

Subcommands:
  inspect    read-only preflight: what geometry CitySmith found and what
             each capability can/can't do with it, without writing anything
  crop       extract a named subset of buildings by gml:id out of a larger file
  merge      combine several CityGML files into one
  lod        derive and embed lower LODs (LOD0/1/2) from an LOD3 or LOD2 source
  semantics  apply the easy-tier semantic fixes (ids, function, type, aggregate)
  convert    export CityGML to CityJSON 1.1
  validate   check the XML against the CityGML 2.0 schemas, then run the
             CityDoctor2 external validator and report the results
"""

import argparse
import glob
import json
import os
import sys

from . import __version__
from .core import enhance, inspect as inspect_source
from .crop import crop as crop_source
from .merge import merge as merge_sources, MergeError
from .semantics import CHIMNEY_MAX_SPAN, enhance_semantics
from .cityjson import convert
from .citydoctor import validate, CityDoctorNotFound, CityDoctorError
from .schema import validate_schema, SchemaError


def _default_out(path, suffix, ext=None):
    base = path.rsplit(".", 1)[0]
    return f"{base}{suffix}.{ext}" if ext else f"{base}{suffix}.gml"


def _write_report(path, data):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2)
    print(f"report              : {path}")


# --- inspect -------------------------------------------------------------------

_PATTERN_LABEL = {
    "solid": "aggregating Solid (CityGRID/3DCityDB style)",
    "surfaces": "per-surface MultiSurface, no Solid (e.g. SketchUp/FME-exported data)",
}


def _mb(n) -> str:
    return f"{n / 1e6:.1f} MB"


def _fmt_extent(ext) -> str:
    if ext is None:
        return "none"
    lo, hi = ext
    size = "  ".join(f"{h - l:.0f}" for l, h in zip(lo[:3], hi[:3]))
    return (f"{' '.join(f'{v:.2f}' for v in lo)}  to  {' '.join(f'{v:.2f}' for v in hi)}"
            f"   (size {size})")


def _print_file_facts(f) -> None:
    print("File")
    print(f"  size               : {_mb(f.size_bytes)}")
    print(f"  CityGML version    : {f.citygml_version or 'not CityGML (unknown root namespace)'}")
    if f.citygml_version and f.citygml_version != "2.0":
        print("    CitySmith works on CityGML 2.0; citygml-tools can upgrade or convert others")
    if f.srs_names:
        srs = ", ".join(f"{s} ({n}x)" for s, n in f.srs_names.items())
        print(f"  coordinate system  : {srs}")
        if len(f.srs_names) > 1:
            print("    several srsName values: CitySmith assumes one CRS per file")
    else:
        print("  coordinate system  : none declared")
    print(f"  extent (measured)  : {_fmt_extent(f.extent_measured)}")
    print(f"    {f.extent_note}")
    print("  top-level objects  : " + (", ".join(f"{t} {n}" for t, n in f.top_level_types.items())
                                       or "none"))
    if f.building_elements:
        print("  building elements  : " + ", ".join(f"{t} {n}"
                                                    for t, n in f.building_elements.items()))
    attrs = [f"{name} {v['present']}/{v['of']}" for name, v in f.building_attributes.items()]
    if attrs:
        print("  building attributes: " + ", ".join(attrs))
        mh = f.building_attributes.get("measuredHeight", {})
        if mh.get("of") and mh.get("present") == 0:
            print("    no measuredHeight: lod --lod1-height measured would fall back to "
                  "'average' everywhere")
    if f.generic_attributes:
        print("  generic attributes : " + ", ".join(
            f"{name} ({v['type']}, {v['count']}x)" for name, v in f.generic_attributes.items()))
    a = f.appearance
    if a.get("parameterized_textures") or a.get("georeferenced_textures") or a.get("materials"):
        themes = ", ".join(f"{t} ({n})" for t, n in a["themes"].items()) or "none"
        print(f"  appearance         : {a['parameterized_textures']} texture(s), "
              f"{a['georeferenced_textures']} georeferenced, {a['materials']} material(s); "
              f"themes: {themes}")
        print(f"    image files      : {a['image_files']} referenced, "
              f"{_mb(a['image_bytes'])} found next to the file, "
              f"{a['image_files_missing']} missing")
    else:
        print("  appearance         : none (no textures or materials)")
    if f.namespaces_without_schema:
        print("  extensions (ADEs) without a bundled schema:")
        for ns in f.namespaces_without_schema:
            print(f"    {ns}")
    if f.schema is not None:
        s = f.schema
        if not s["checked"]:
            print(f"  schema             : not checked ({s['note']})")
        elif s["valid"]:
            print("  schema             : valid (CityGML 2.0)")
        else:
            print(f"  schema             : INVALID, {s['error_count']} error(s); first:")
            for m in s["first_errors"]:
                print(f"    line {m['line']}: {m['message'][:150]}")
            print("    full list: citysmith validate <file> --schema-only")
    print()


def _print_comparison(cmp) -> None:
    print("=" * 70)
    print("Comparison of the files (merge preflight)")
    print("  CityGML versions   : " + ", ".join(
        f"{v} ({os.path.basename(p)})" for p, v in cmp["citygml_versions"].items()))
    print(f"  same CRS           : {'yes' if cmp['same_crs'] else 'NO'}")
    for path, srs in cmp["srs_names"].items():
        print(f"    {', '.join(srs) or 'none':24} {os.path.basename(path)}")
    if cmp["shared_top_level_ids"]:
        for s in cmp["shared_top_level_ids"]:
            a, b = (os.path.basename(x) for x in s["files"])
            print(f"  shared ids         : {s['count']} in both {a} and {b}, "
                  f"e.g. {', '.join(s['examples'])}")
    else:
        print("  shared ids         : none")
    pairs = ["{} + {}".format(*(os.path.basename(x) for x in p))
             for p in cmp["overlapping_extents"]]
    print(f"  overlapping extents: {'; '.join(pairs) or 'none'}")
    print(f"  merge preflight    : {cmp['merge_preflight'].upper()}")
    for p in cmp["problems"]:
        print(f"    problem: {p}")
    for n in cmp["notes"]:
        print(f"    note: {n}")


def _cmd_inspect(args) -> int:
    inputs = _expand_inputs(args.inputs)
    reports = {}
    for i, path in enumerate(inputs):
        if i:
            print("=" * 70)
        reports[path] = _inspect_one(path, args)
    if len(inputs) > 1:
        from .facts import compare_files
        cmp = compare_files([r.file for r in reports.values()])
        _print_comparison(cmp)
        if args.report:
            _write_report(args.report, {"files": {p: r.to_dict() for p, r in reports.items()},
                                        "comparison": cmp})
    elif args.report:
        _write_report(args.report, reports[inputs[0]].to_dict())
    return 0


def _inspect_one(path, args):
    print(f"reading  : {path}")
    report = inspect_source(path, limit=args.limit, with_schema=args.schema)
    print()
    _print_file_facts(report.file)
    print("Buildings")
    print(f"features found      : {report.features}")
    print(f"  usable, LOD3       : {report.source_lod3}")
    print(f"  usable, LOD2       : {report.source_lod2}")
    print(f"  unclassified       : {report.source_unclassified} "
          "(geometry found, but no wall/roof/ground distinction: not processable)")
    print(f"  no geometry found  : {report.source_none}")
    print(f"  pattern: solid     : {report.pattern_solid}")
    print(f"  pattern: surfaces  : {report.pattern_surfaces}")
    print(f"  BuildingInstallations: {report.installations}")
    print()
    print("gml:id coverage (mandatory per SIG3D Modeling Guide Part 2):")
    missing_types = []
    for name, counts in sorted(report.id_coverage.items()):
        total, missing = counts["total"], counts["missing"]
        print(f"  {name:22}: {total - missing}/{total} have gml:id")
        if missing:
            missing_types.append(name)
    if missing_types:
        print(f"  -> citysmith semantics will fill these in (run without --no-ids): "
              f"{', '.join(missing_types)}")
    print()
    print("What each capability will do with this file:")
    usable = report.source_lod3 + report.source_lod2
    print(f"  lod (LOD1/LOD0)    : {'yes, ' + str(usable) + ' feature(s)' if usable else 'no usable source'}")
    print(f"  lod (LOD2)         : {'yes, ' + str(report.source_lod3) + ' feature(s)' if report.source_lod3 else 'no'} "
          "(needs an LOD3 source; LOD2-sourced features have nothing to derive there)")
    print(f"  semantics          : {'yes, ' + str(report.installations) + ' installation(s) to classify' if report.installations else 'no BuildingInstallations found'}")
    print("  convert            : yes, whatever geometry/semantics is already present converts to CityJSON")
    print("  validate           : yes, schema check + CityDoctor2 both work on the raw file "
          "regardless of pattern")
    if report.source_unclassified:
        print()
        print(f"Note: {report.source_unclassified} feature(s) have geometry CitySmith can see but not use, "
              "a flat MultiSurface with no boundedBy thematic classification, so there's no way to tell "
              "which polygon is the roof, wall or ground. Not a bug, just not enough information in the "
              "source data for this tool's approach.")
    print()
    return report


# --- crop ----------------------------------------------------------------------

def _read_ids(args) -> list[str]:
    ids = []
    if args.ids:
        ids.extend(x.strip() for x in args.ids.split(",") if x.strip())
    if args.ids_file:
        with open(args.ids_file, encoding="utf-8") as fh:
            ids.extend(line.strip() for line in fh if line.strip())
    return ids


def _cmd_crop(args) -> int:
    ids = _read_ids(args)
    if not ids:
        print("error: no ids given, use --ids and/or --ids-file", file=sys.stderr)
        return 2
    out = args.output or _default_out(args.input, "_crop")
    print(f"reading  : {args.input}")
    report = crop_source(args.input, out, ids)
    print(f"written  : {out}")
    print(f"requested: {report.requested}   kept: {report.kept}")
    if report.missing_ids:
        print(f"  not found in source: {len(report.missing_ids)}")
        for fid in report.missing_ids[:10]:
            print(f"    {fid}")
        if len(report.missing_ids) > 10:
            print(f"    ... and {len(report.missing_ids) - 10} more")
    if report.appearance_pruned:
        print(f"  appearance references pruned (pointed at removed geometry): "
              f"{report.appearance_pruned}")
    if args.report:
        _write_report(args.report, report.to_dict())
    return 0 if not report.missing_ids else 1


# --- merge -------------------------------------------------------------------

def _expand_inputs(patterns):
    """Expand wildcards ourselves: cmd.exe and PowerShell pass `tile_*.gml`
    through literally, unlike POSIX shells. A pattern matching nothing is
    kept as given so the later read fails with the user's own path."""
    paths = []
    for pattern in patterns:
        matches = sorted(glob.glob(pattern)) if glob.has_magic(pattern) else []
        paths.extend(matches or [pattern])
    return paths


def _cmd_merge(args) -> int:
    inputs = _expand_inputs(args.inputs)
    out = args.output or _default_out(inputs[0], "_merged")
    for path in inputs:
        print(f"reading  : {path}")
    try:
        report = merge_sources(inputs, out, on_duplicate_id=args.on_duplicate_id)
    except MergeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    print(f"written  : {out}")
    print(f"srsName  : {report.srs_name or 'not declared'}")
    if report.srs_unknown:
        print(f"  no srsName declared in: {', '.join(report.srs_unknown)}")
    for path, count in report.members_per_input.items():
        print(f"  {count:7} features in {path}")
    print(f"features written    : {report.members_written}")
    if report.duplicate_ids_skipped:
        print(f"duplicate ids skipped (already in an earlier input): "
              f"{len(report.duplicate_ids_skipped)}")
        for fid in report.duplicate_ids_skipped[:10]:
            print(f"    {fid}")
        if len(report.duplicate_ids_skipped) > 10:
            print(f"    ... and {len(report.duplicate_ids_skipped) - 10} more")
    if report.duplicate_ids_renamed:
        print(f"duplicate feature ids kept under a new id: {len(report.duplicate_ids_renamed)}")
    if report.ids_renamed:
        print(f"clashing gml:ids renamed (references updated): {report.ids_renamed}")
    if report.possible_duplicates:
        print(f"possible duplicates (bounding boxes overlap, different ids, "
              f"NOT removed): {len(report.possible_duplicates)}")
        for d in report.possible_duplicates[:10]:
            print(f"    {d['id']}  overlaps  {d['overlaps_id']}  ({d['bbox_overlap']:.0%})")
        if len(report.possible_duplicates) > 10:
            print(f"    ... and {len(report.possible_duplicates) - 10} more")
    if report.texture_paths_rewritten:
        print(f"texture paths rewritten to resolve from the output folder: "
              f"{report.texture_paths_rewritten}")
    if report.texture_files_missing:
        print(f"texture files not found: {len(report.texture_files_missing)}")
    if report.appearance_pruned:
        print(f"appearance references pruned (pointed at skipped features): "
              f"{report.appearance_pruned}")
    if args.report:
        _write_report(args.report, report.to_dict())
    return 0


# --- lod ---------------------------------------------------------------------

def _cmd_lod(args) -> int:
    levels = tuple(int(x) for x in args.levels.split(",") if x.strip() != "")
    out = args.output or _default_out(args.input, "_lod")
    print(f"reading  : {args.input}")
    try:
        report = enhance(args.input, out, levels=levels, keep_source=not args.lower_only,
                         lod1_height=args.lod1_height, limit=args.limit)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    print(f"written  : {out}")
    print(f"mode                : {report.mode}   levels: {list(report.levels)}")
    print(f"features processed  : {report.features}  "
          f"(sourced from LOD3: {report.source_lod3}, from LOD2: {report.source_lod2}, "
          f"no usable source: {report.source_none})")
    if 2 in levels:
        print(f"  walls de-holed    : {report.walls_deholed} "
              f"(holes filled: {report.interior_rings_removed})")
        if report.lod2_already_present:
            print(f"  LOD2 already present, nothing to derive: {report.lod2_already_present} "
                  "feature(s) (LOD2 can only be derived from an LOD3 source)")
        print("  LOD2 watertightness (report-only; reflects source LOD3 quality):")
        for k in ("watertight", "1-4_open_edges", "5-20_open_edges", "20+_open_edges"):
            print(f"    {k:16}: {report.quality_buckets[k]}")
    if 1 in levels:
        print(f"  LOD1 added/skipped: {report.lod1_added}/{report.lod1_skipped}")
        if report.lod1_composite:
            print(f"    of which multi-part (footprint split by a passage): "
                  f"{report.lod1_composite}")
        if report.lod1_pieces_skipped:
            print(f"    ground pieces too small to extrude: {report.lod1_pieces_skipped}")
        if args.lod1_height == "measured":
            print(f"    height from bldg:measuredHeight: {report.lod1_measured_used}")
            missing = report.lod1_measured_missing_ids
            if missing:
                print(f"    no usable measuredHeight, used 'average' instead: {len(missing)}")
                for fid in missing[:10]:
                    print(f"      {fid}")
                if len(missing) > 10:
                    print(f"      ... and {len(missing) - 10} more")
            mismatch = report.lod1_measured_mismatch
            if mismatch:
                print(f"    measuredHeight far from the geometry's own height "
                      f"(used anyway): {len(mismatch)}")
                for m in mismatch[:10]:
                    print(f"      {m['id']}: measured {m['measured_m']} m, "
                          f"geometry {m['geometric_m']} m")
                if len(mismatch) > 10:
                    print(f"      ... and {len(mismatch) - 10} more")
    if 0 in levels:
        print(f"  LOD0 added/skipped: {report.lod0_added}/{report.lod0_skipped}")
    if report.kept_empty_ids:
        print(f"  kept without geometry: {len(report.kept_empty_ids)} "
              "(reported, never dropped)")
        for fid in report.kept_empty_ids[:10]:
            print(f"    {fid}")
        if len(report.kept_empty_ids) > 10:
            print(f"    ... and {len(report.kept_empty_ids) - 10} more")
    if args.report:
        _write_report(args.report, report.to_dict())
    return 0


# --- semantics ---------------------------------------------------------------

def _cmd_semantics(args) -> int:
    out = args.output or _default_out(args.input, "_sem")
    print(f"reading  : {args.input}")
    report = enhance_semantics(args.input, out, add_ids=not args.no_ids,
                               classify=not args.no_classify, aggregate=not args.no_aggregate,
                               overwrite_ids=args.overwrite_ids)
    print(f"written  : {out}")
    print(f"ids added           : {report.ids_added}")
    if report.ids_overwritten:
        print(f"ids overwritten     : {report.ids_overwritten}")
    print(f"functions added     : {report.functions_added}")
    print(f"type attrs added    : {report.types_added}")
    print(f"lod3Geometry added  : {report.lod3geometry_added}")
    c = report.classified
    print(f"classified          : {sum(c.values())} total "
          f"({c['balcony']} balcony, {c['chimney']} chimney, {c['unknown']} unknown)")
    if report.too_large_for_chimney:
        n = len(report.too_large_for_chimney)
        print(f"  unknown because above the eave but wider than {CHIMNEY_MAX_SPAN} m "
              f"(cornice, parapet, dormer?): {n}")
        for fid in report.too_large_for_chimney[:10]:
            print(f"    {fid}")
        if n > 10:
            print(f"    ... and {n - 10} more")
    if report.on_roof_window:
        n = len(report.on_roof_window)
        print(f"  unknown because a roof window sits inside (window frame?): {n}")
        for fid in report.on_roof_window[:10]:
            print(f"    {fid}")
        if n > 10:
            print(f"    ... and {n - 10} more")
    if report.no_anchor_ids:
        print(f"  ids with no owning Building/BuildingPart found, fell back to the old "
              f"UUID scheme: {len(report.no_anchor_ids)}")
        for fid in report.no_anchor_ids[:10]:
            print(f"    {fid}")
        if len(report.no_anchor_ids) > 10:
            print(f"    ... and {len(report.no_anchor_ids) - 10} more")
    if args.report:
        _write_report(args.report, report.to_dict())
    return 0


# --- convert -----------------------------------------------------------------

def _cmd_convert(args) -> int:
    out = args.output or _default_out(args.input, "", ext="city.json")
    print(f"reading  : {args.input}")
    report = convert(args.input, out, precision=args.precision)
    print(f"written  : {out}")
    print(f"city objects        : {report.city_objects} "
          f"({report.buildings} buildings, {report.parts} parts)")
    print(f"geometries          : {report.geometries}  by lod: {report.lods}")
    print(f"vertices            : {report.vertices}")
    if args.report:
        _write_report(args.report, report.to_dict())
    return 0


# --- validate ------------------------------------------------------------------

def _print_schema_report(sr) -> None:
    if not sr.checked:
        print(f"schema              : not checked ({sr.note})")
        return
    if sr.valid:
        print("schema              : valid (CityGML 2.0)")
    else:
        print(f"schema              : INVALID, {sr.error_count} error(s)")
        for m in sr.messages[:10]:
            print(f"    line {m['line']}, col {m['column']}: {m['message']}")
        if sr.error_count > 10:
            print(f"    ... and {sr.error_count - 10} more (all of them in --report)")
    if sr.unknown_namespaces:
        print("  namespaces without a schema (extensions, give one with --schema-file):")
        for ns in sr.unknown_namespaces:
            print(f"    {ns}")
    if sr.note and sr.checked:
        print(f"  note: {sr.note}")


def _cmd_validate(args) -> int:
    print(f"reading  : {args.input}")
    try:
        sr = validate_schema(args.input, extra_schemas=args.schema_file)
    except SchemaError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    _print_schema_report(sr)
    schema_failed = sr.checked and not sr.valid
    if args.schema_only:
        if args.report:
            _write_report(args.report, {"schema": sr.to_dict()})
        return 1 if schema_failed else 0

    try:
        report = validate(args.input, citydoctor_home=args.citydoctor_home,
                          config_path=args.config, timeout=args.timeout,
                          pdf_path=args.pdf)
    except CityDoctorNotFound as exc:
        print(f"error: {exc}", file=sys.stderr)
        print("(the schema check above ran anyway; use --schema-only to skip CityDoctor2)",
              file=sys.stderr)
        return 2
    except CityDoctorError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    print(f"xml report          : {report.xml_report_path}")
    if report.pdf_report_path:
        print(f"pdf report          : {report.pdf_report_path}")
    print(f"buildings           : {report.num_buildings}")
    print(f"buildings w/ errors : {report.num_error_buildings}")
    print(f"total errors        : {report.total_errors}")
    if report.error_counts:
        print("error breakdown:")
        for name, count in sorted(report.error_counts.items(), key=lambda kv: -kv[1]):
            print(f"    {name:44}: {count}")
    if args.report:
        # CityDoctor2 keys stay at the top level as before; the schema result
        # is added alongside.
        _write_report(args.report, {**report.to_dict(), "schema": sr.to_dict()})
    return 0 if report.num_error_buildings == 0 and not schema_failed else 1


# Every subcommand's --help ends with a runnable example, on the theory that
# a copy-pasteable command teaches faster than a flag list on its own.
# RawDescriptionHelpFormatter is required for the epilog's line breaks to
# survive; argparse otherwise re-wraps and collapses them into one paragraph.
_REPORT_HELP = "also write the full machine-readable result as JSON to this path"


def _sub(sub, name, *, help, epilog, description=None):
    return sub.add_parser(
        name, help=help, epilog=epilog, description=description or help,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="citysmith", description="A CityGML enhancer.")
    p.add_argument("--version", action="version", version=f"citysmith {__version__}")
    sub = p.add_subparsers(dest="command", required=True)

    insp = _sub(sub, "inspect",
                help="read-only preflight: what's in this file and what each capability "
                     "can do with it",
                description="Read-only preflight, nothing is written. Per file:\n"
                            "  - file facts: CityGML version, coordinate system, extent,\n"
                            "    object types, textures, building and generic attributes,\n"
                            "    extensions without a schema (--schema adds a schema check)\n"
                            "  - per building: which LOD CitySmith can use, gml:id coverage,\n"
                            "    and what each command can do with the file\n"
                            "With several files, also a comparison that works as a merge\n"
                            "preflight: same CRS, ids in more than one file, overlapping extents.",
                epilog="examples:\n"
                       "  citysmith inspect unfamiliar_city_model.gml --schema\n"
                       "  citysmith inspect part_a.gml part_b.gml")
    insp.add_argument("inputs", nargs="+", help="one or more CityGML files")
    insp.add_argument("--schema", action="store_true",
                       help="also check each file against the CityGML 2.0 schemas")
    insp.add_argument("--limit", type=int, default=None,
                       help="only look at the first N features per file (quick check on a huge "
                            "file); the file facts always cover the whole file")
    insp.add_argument("--report", help=_REPORT_HELP)
    insp.set_defaults(func=_cmd_inspect)

    crop = _sub(sub, "crop",
                help="extract a named subset of buildings by gml:id",
                epilog="examples:\n"
                       "  citysmith crop citywide.gml --ids ID1,ID2,ID3 -o area.gml\n"
                       "  citysmith crop citywide.gml --ids-file wanted_ids.txt -o area.gml")
    crop.add_argument("input", help="source CityGML file")
    crop.add_argument("-o", "--output",
                       help="output file (default: <input>_crop.gml next to the source)")
    crop.add_argument("--ids", help="comma-separated gml:id list to keep")
    crop.add_argument("--ids-file", help="file with one gml:id per line to keep; combined "
                       "with --ids if both are given")
    crop.add_argument("--report", help=_REPORT_HELP)
    crop.set_defaults(func=_cmd_crop)

    merge = _sub(sub, "merge",
                 help="combine several CityGML files into one",
                 description="Appends every later input to the first one. Inputs must be\n"
                             "CityGML 2.0 with the same srsName (no reprojection). A feature\n"
                             "whose gml:id already exists is skipped as a duplicate (or kept\n"
                             "under a new id with --on-duplicate-id rename); any other clashing\n"
                             "gml:id is renamed with an m<N>_ prefix and its references follow.\n"
                             "Features from different files whose bounding boxes overlap are\n"
                             "reported as possible duplicates, never removed.",
                 epilog="examples:\n"
                        "  citysmith merge part_a.gml part_b.gml -o area.gml\n"
                        "  citysmith merge tile_*.gml -o city.gml --report merge.json")
    merge.add_argument("inputs", nargs="+", help="two or more CityGML files; the first is the base")
    merge.add_argument("-o", "--output",
                        help="output file (default: <first input>_merged.gml next to it)")
    merge.add_argument("--on-duplicate-id", choices=["skip", "rename"], default="skip",
                        help="a feature whose gml:id is already in an earlier input: 'skip' "
                             "(default, same object delivered twice) or 'rename' (keep both)")
    merge.add_argument("--report", help=_REPORT_HELP)
    merge.set_defaults(func=_cmd_merge)

    lod = _sub(sub, "lod",
               help="derive and embed lower LODs from LOD3 or LOD2 source",
               epilog="examples:\n"
                      "  citysmith lod city_lod3.gml --levels 0,1,2\n"
                      "  citysmith lod city_lod3.gml --levels 2 --lower-only -o city_lod2.gml")
    lod.add_argument("input", help="source CityGML file, LOD3 or LOD2")
    lod.add_argument("-o", "--output",
                      help="output file (default: <input>_lod.gml next to the source)")
    lod.add_argument("--levels", default="2",
                      help="comma list of LODs to derive, any of 0,1,2 (default 2). LOD1/LOD0 "
                           "work from an LOD3 or LOD2 source; LOD2 needs an LOD3 source.")
    lod.add_argument("--lower-only", action="store_true",
                      help="strip the source geometry, keep only the newly derived lower LODs")
    lod.add_argument("--lod1-height", choices=["average", "eave", "ridge", "measured"],
                      default="average",
                      help="LOD1 block top, per SIG3D Part 2 sec 2.4: 'average' (default, "
                           "(Min. Eaves + Max. Ridge) / 2), 'eave' (Min. Eaves Height), "
                           "'ridge' (Max. Ridge Height) or 'measured' (the building's own "
                           "bldg:measuredHeight above the ground; 'average' where it has none)")
    lod.add_argument("--limit", type=int, default=None,
                      help="only process the first N features")
    lod.add_argument("--report", help=_REPORT_HELP)
    lod.set_defaults(func=_cmd_lod)

    sem = _sub(sub, "semantics",
               help="apply easy-tier semantic fixes",
               description="Applies three fixes, all ON by default: a plain run with no flags\n"
                           "does all three.\n"
                           "  1) assigns gml:ids to anything missing one (Building, BuildingPart,\n"
                           "     BuildingInstallation, every boundary surface type and every\n"
                           "     Window/Door), readable and anchored to the owning building's own\n"
                           "     id, e.g. JAPR34_wall_0001, JAPR34_window_0007 -- per SIG3D Part 2,\n"
                           "     gml:id is mandatory on all of these, not just Building itself.\n"
                           "     Existing ids (including old opaque UUID-style ones from an\n"
                           "     earlier citysmith version) are left alone unless --overwrite-ids\n"
                           "     is given.\n"
                           "  2) classifies every BuildingInstallation as balcony or chimney\n"
                           "     (an OuterFloorSurface means balcony outright; otherwise, below\n"
                           "     the building's eave height is a balcony, above it a\n"
                           "     chimney/roof structure)\n"
                           "  3) builds the lod3Geometry aggregate element\n"
                           "There is no flag that turns classification 'on'. It already runs\n"
                           "unless you explicitly skip it with --no-classify.",
               epilog="examples:\n"
                      "  citysmith semantics city_lod3.gml -o city_sem.gml --report sem.json\n"
                      "  citysmith semantics city_sem.gml -o city_sem2.gml --overwrite-ids")
    sem.add_argument("input", help="source CityGML file (needs an LOD3 source)")
    sem.add_argument("-o", "--output",
                      help="output file (default: <input>_sem.gml next to the source)")
    sem.add_argument("--no-ids", action="store_true",
                      help="skip assigning gml:ids to features/surfaces that don't have one "
                           "(runs by default)")
    sem.add_argument("--overwrite-ids", action="store_true",
                      help="also replace ids that already exist (including old UUID-style ones) "
                           "with the readable scheme; default is to fill only what's missing and "
                           "leave existing ids untouched")
    sem.add_argument("--no-classify", action="store_true",
                      help="skip balcony/chimney classification of BuildingInstallations "
                           "(runs by default)")
    sem.add_argument("--no-aggregate", action="store_true",
                      help="skip building the lod3Geometry aggregate element (runs by default)")
    sem.add_argument("--report", help=_REPORT_HELP)
    sem.set_defaults(func=_cmd_semantics)

    conv = _sub(sub, "convert",
                help="export CityGML to CityJSON 1.1",
                epilog="example:\n  citysmith convert city_multiLOD.gml -o city.city.json")
    conv.add_argument("input", help="source CityGML file")
    conv.add_argument("-o", "--output",
                       help="output file (default: <input>.city.json next to the source)")
    conv.add_argument("--precision", type=int, default=3, help="coordinate decimals (default 3)")
    conv.add_argument("--report", help=_REPORT_HELP)
    conv.set_defaults(func=_cmd_convert)

    val = _sub(sub, "validate",
               help="check XML structure against the CityGML 2.0 schemas, then run "
                    "the CityDoctor2 external validator",
               description="Two checks, in this order:\n"
                           "  1) schema: is the file valid XML for CityGML 2.0 (which elements,\n"
                           "     in which order)? Built in, offline, no Java needed; the\n"
                           "     official schemas ship with CitySmith.\n"
                           "  2) CityDoctor2: geometry and semantics (closed solids, planarity,\n"
                           "     ring orientation, ...). Needs a separate CityDoctor2 download.\n"
                           "Use --schema-only to run just the first.",
               epilog="examples:\n"
                      "  citysmith validate city.gml --schema-only\n"
                      "  citysmith validate city.gml --pdf report.pdf --report report.json")
    val.add_argument("input", help="CityGML file to validate")
    val.add_argument("--schema-only", action="store_true",
                     help="only check against the CityGML 2.0 schemas, skip CityDoctor2")
    val.add_argument("--schema-file", action="append", default=[], metavar="XSD",
                     help="extra XML schema for extension (ADE) content in the file; "
                          "repeatable. Local ADE schemas named in the file itself are "
                          "found automatically")
    val.add_argument("--citydoctor-home", help="path to an unzipped CityDoctor2 release "
                     "(or set CITYSMITH_CITYDOCTOR_HOME)")
    val.add_argument("--config", help="CityDoctor2 validation plan YAML (default: bundled)")
    val.add_argument("--timeout", type=int, default=600,
                      help="seconds to wait for CityDoctor2 before giving up (default 600)")
    val.add_argument("--report", help=_REPORT_HELP)
    val.add_argument("--pdf", help="also render a human-readable PDF validation report "
                     "at this path (CityDoctor2's own -pdfreport)")
    val.set_defaults(func=_cmd_validate)
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
