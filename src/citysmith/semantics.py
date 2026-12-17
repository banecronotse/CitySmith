"""Semantic enhancer (easy tier).

Applies the project's LoD3 rulebook fixes that need no geometry surgery:

  * ensure every feature, building installation, opening and thematic
    boundary surface carries a persistent gml:id, readable and anchored to
    its owning Building/BuildingPart's own id (e.g. `JAPR34_wall_0001`)
    rather than an opaque UUID,
  * classify each building installation as balcony or chimney (floor test,
    then eave test, then shape test; a chimney must also be chimney sized),
  * add the required bldg:function code and a `type` generic attribute,
  * add an aggregating bldg:lod3Geometry that references the installation's
    boundary polygons, if one is missing.

Heavier corrections (BuildingPart to installation restructuring, collapsing
thick balconies to single surfaces, reclassifying faces by orientation) are out
of scope here and are left for a later tier.
"""

from __future__ import annotations

import math
import uuid
from collections import defaultdict
from dataclasses import dataclass, field

from lxml import etree

from .citygml import (BLDG, GML, ID_REQUIRED_LOCALNAMES, NS, gml_id, localname, q,
                      sort_building_properties)
from .geometry import parse_pos_list

GEN = NS["gen"]
_ID_NAMESPACE = uuid.UUID("1b9d6bcd-0c6f-5a1e-9d0a-10b0c0ffee00")

# CityGML BuildingInstallation_function codes (SIG3D standard code list).
FUNCTION_CODES = {"chimney": "1030", "balcony": "1000"}

# Largest footprint diameter (metres, horizontal) still accepted as a chimney.
# Set from samples of 505 Belgrade LOD3 buildings, labelled by eye: between
# 2.5 and 3 m 7 of 10 were chimneys, between 3 and 4.5 m 1 of 10 (the rest
# cornices, parapet strips, roof edges and dormers). Larger ones are left
# unknown and listed in the report instead of being guessed.
CHIMNEY_MAX_SPAN = 3.0

# A chimney candidate whose bounding box (grown by this margin, metres) holds
# the centre of a roof window is the frame of that window, not a chimney. On
# the Belgrade data 178 of 1,796 chimney candidates were such frames.
ROOF_WINDOW_MARGIN = 0.3

# Building/BuildingPart are the anchor everything else is named from, not
# something this scheme renames; they keep whatever id the source already
# gives them (or fall back to the old deterministic UUID scheme if missing).
_ANCHOR_LOCALNAMES = ("Building", "BuildingPart")

# Readable id scheme: <anchor's own gml:id>_<type>_<counter, min. 4 digits>.
_TYPE_LABEL = {
    "WallSurface": "wall",
    "RoofSurface": "roof",
    "GroundSurface": "ground",
    "OuterFloorSurface": "outerfloor",
    "OuterCeilingSurface": "outerceiling",
    "ClosureSurface": "closure",
    "Window": "window",
    "Door": "door",
    "BuildingInstallation": "installation",
}

# Everything ID_REQUIRED_LOCALNAMES covers except BuildingInstallation, which
# is handled in its own pass further down (its id is always assigned there,
# regardless of the add_ids flag, matching the project's long-standing
# behaviour: classification/function/type/lod3Geometry all need an
# installation id to work with even when the caller only wants ids skipped
# on everything else).
_ID_REQUIRED_GENERAL = ID_REQUIRED_LOCALNAMES - {"BuildingInstallation"}


@dataclass
class SemanticReport:
    ids_added: int = 0
    ids_overwritten: int = 0
    no_anchor_ids: list = field(default_factory=list)
    functions_added: int = 0
    types_added: int = 0
    lod3geometry_added: int = 0
    classified: dict = field(default_factory=lambda: {"chimney": 0, "balcony": 0, "unknown": 0})
    # ids of roof installations left unknown because they are too large for a chimney
    too_large_for_chimney: list = field(default_factory=list)
    # ids of chimney candidates left unknown because a roof window sits inside
    # them (in practice the frame of that roof window)
    on_roof_window: list = field(default_factory=list)

    def to_dict(self) -> dict:
        return self.__dict__.copy()


def _det_id(seed: str) -> str:
    return f"UUID_{uuid.uuid5(_ID_NAMESPACE, seed)}"


def _first_polygon_id(el):
    for poly in el.iter(q(GML, "Polygon")):
        pid = poly.get(q(GML, "id"))
        if pid:
            return pid
    return None


def _nearest_building_or_part(el):
    """gml:id of the nearest ancestor Building/BuildingPart, skipping over
    any enclosing BuildingInstallation (so e.g. a window on a dormer's own
    wall still anchors to the real building, not the installation). None if
    there isn't one, or if that ancestor itself has no id yet."""
    for anc in el.iterancestors():
        if localname(anc) in _ANCHOR_LOCALNAMES:
            return gml_id(anc)
    return None


def _assign_id(el, ln: str, counters: dict, report: SemanticReport, *, overwrite_ids: bool) -> str:
    """Ensure `el` (localname `ln`) has a gml:id.

    Building/BuildingPart ids are the anchor everything else is named from
    and are never rewritten by this scheme, only filled in if genuinely
    missing (rare: most source data already keys buildings by their own
    id). Everything else gets `<anchor>_<type>_<counter>`; if no anchor can
    be found (a boundary surface outside any Building/BuildingPart, which
    shouldn't happen in well-formed CityGML but source data varies), falls
    back to the old deterministic UUID scheme and is reported by id rather
    than silently accepted or dropped.
    """
    existing = gml_id(el)
    if ln in _ANCHOR_LOCALNAMES:
        if existing:
            return existing
        new = _det_id(f"{_first_polygon_id(el) or 'feature'}:{ln}:id")
        el.set(q(GML, "id"), new)
        report.ids_added += 1
        return new

    if existing and not overwrite_ids:
        return existing

    anchor = _nearest_building_or_part(el)
    type_label = _TYPE_LABEL[ln]
    if anchor:
        counters[(anchor, type_label)] += 1
        new = f"{anchor}_{type_label}_{counters[(anchor, type_label)]:04d}"
    else:
        seed = _first_polygon_id(el) or f"{ln}:{el.sourceline}"
        new = _det_id(f"{seed}:{ln}:id")
        report.no_anchor_ids.append(new)
    el.set(q(GML, "id"), new)
    if existing:
        report.ids_overwritten += 1
    else:
        report.ids_added += 1
    return new


def _z_extent(el):
    """(min_z, max_z) over every posList under an element, or None."""
    zs = [p[2] for pos in el.iter(q(GML, "posList")) if pos.text
          for p in parse_pos_list(pos.text)]
    return (min(zs), max(zs)) if zs else None


def _nearest_feature(el):
    for anc in el.iterancestors():
        ln = localname(anc)
        if ln in ("BuildingInstallation", "Building", "BuildingPart"):
            return anc, ln
    return None, None


def compute_eaves(root):
    """Eave (lowest main-roof height) per feature and per top building.

    Keys are element sourcelines (stable across lxml proxy objects). Roof
    surfaces belonging to a BuildingInstallation are ignored, so only the main
    building shell defines the eave.
    """
    feature_eave: dict = {}
    building_eave: dict = {}
    for rs in root.iter(q(BLDG, "RoofSurface")):
        owner, owner_ln = _nearest_feature(rs)
        if owner is None or owner_ln == "BuildingInstallation":
            continue
        ext = _z_extent(rs)
        if ext is None:
            continue
        z = ext[0]
        ol = owner.sourceline
        if ol not in feature_eave or z < feature_eave[ol]:
            feature_eave[ol] = z
        buildings = [a for a in rs.iterancestors() if localname(a) == "Building"]
        if buildings:
            bl = buildings[-1].sourceline
            if bl not in building_eave or z < building_eave[bl]:
                building_eave[bl] = z
    return feature_eave, building_eave


def eave_for(inst, feature_eave, building_eave):
    """Reference eave for an installation: its nearest feature's own eave, else
    the eave of the top building it belongs to."""
    top_bl = None
    for anc in inst.iterancestors():
        ln = localname(anc)
        if ln in ("Building", "BuildingPart") and anc.sourceline in feature_eave:
            return feature_eave[anc.sourceline]
        if ln == "Building":
            top_bl = anc.sourceline
    return building_eave.get(top_bl) if top_bl is not None else None


def _horizontal_span(el):
    """Largest horizontal distance between any two vertices under an element
    (its footprint diameter, independent of orientation), or None."""
    pts = set()
    for pos in el.iter(q(GML, "posList")):
        if pos.text:
            pts.update((round(p[0], 3), round(p[1], 3)) for p in parse_pos_list(pos.text))
    if not pts:
        return None
    pts = list(pts)
    best = 0.0
    for i, (x1, y1) in enumerate(pts):
        for x2, y2 in pts[i + 1:]:
            d = (x1 - x2) ** 2 + (y1 - y2) ** 2
            if d > best:
                best = d
    return math.sqrt(best)


def roof_window_centres(root):
    """Centre points of every Window that sits on a building's own RoofSurface,
    grouped by the sourceline of the top-level Building they belong to."""
    out: dict = defaultdict(list)
    for win in root.iter(q(BLDG, "Window")):
        ancs = list(win.iterancestors())
        if not any(localname(a) == "RoofSurface" for a in ancs):
            continue
        if any(localname(a) == "BuildingInstallation" for a in ancs):
            continue
        tops = [a for a in ancs if localname(a) == "Building"]
        pts = [p for pos in win.iter(q(GML, "posList")) if pos.text
               for p in parse_pos_list(pos.text)]
        if tops and pts:
            n = len(pts)
            out[tops[-1].sourceline].append(tuple(sum(p[i] for p in pts) / n for i in range(3)))
    return out


def _covers_roof_window(inst, roof_windows, margin=ROOF_WINDOW_MARGIN):
    """True if the centre of a roof window of the same building lies inside the
    installation's bounding box, grown by `margin` metres on every side."""
    tops = [a for a in inst.iterancestors() if localname(a) == "Building"]
    centres = roof_windows.get(tops[-1].sourceline) if tops else None
    if not centres:
        return False
    pts = [p for pos in inst.iter(q(GML, "posList")) if pos.text
           for p in parse_pos_list(pos.text)]
    if not pts:
        return False
    lo = [min(p[i] for p in pts) - margin for i in range(3)]
    hi = [max(p[i] for p in pts) + margin for i in range(3)]
    return any(all(lo[i] <= c[i] <= hi[i] for i in range(3)) for c in centres)


def classify_installation(inst, eave=None, mid_z=None, span=None) -> str | None:
    """Classify a BuildingInstallation.

    An OuterFloorSurface is a decisive balcony signal. Otherwise, when the
    building eave is known, an installation whose body sits below the eave is a
    balcony and one above it is a chimney. Without a known eave, fall back to
    surface types (roof+wall box means chimney). A chimney answer also needs
    the footprint to be chimney sized (`span` at most CHIMNEY_MAX_SPAN);
    larger roof structures (cornices, parapets, dormers) are left unknown.
    """
    types = {localname(s) for s in inst.iter() if localname(s).endswith("Surface")}
    if "OuterFloorSurface" in types:
        return "balcony"
    if eave is not None and mid_z is not None:
        kind = "balcony" if mid_z < eave else "chimney"
    elif "RoofSurface" in types and "WallSurface" in types:
        kind = "chimney"
    else:
        return None
    if kind == "chimney" and span is not None and span > CHIMNEY_MAX_SPAN:
        return None
    return kind


def _has_child(el, tag_local: str) -> bool:
    return el.find(q(BLDG, tag_local)) is not None


def _add_string_attribute(el, name: str, value: str) -> None:
    attr = etree.Element(q(GEN, "stringAttribute"))
    attr.set("name", name)
    etree.SubElement(attr, q(GEN, "value")).text = value
    # Generic attributes follow the gml: and core: properties (name,
    # description, creationDate, ...) and precede the feature's own ones.
    idx = next((i for i, c in enumerate(el) if isinstance(c.tag, str)
                and etree.QName(c).namespace not in (GML, NS["core"])), len(el))
    el.insert(idx, attr)


def _add_function(el, code: str) -> None:
    fn = etree.Element(q(BLDG, "function"))
    fn.text = code
    # Place before the first boundedBy (function precedes boundary surfaces).
    idx = next((i for i, c in enumerate(el) if localname(c) == "boundedBy"), len(el))
    el.insert(idx, fn)


def _add_lod3_geometry(inst) -> bool:
    ids = [p.get(q(GML, "id")) for p in inst.iter(q(GML, "Polygon")) if p.get(q(GML, "id"))]
    if not ids:
        return False
    prop = etree.Element(q(BLDG, "lod3Geometry"))
    ms = etree.SubElement(prop, q(GML, "MultiSurface"))
    for pid in ids:
        sm = etree.SubElement(ms, q(GML, "surfaceMember"))
        sm.set(q(NS["xlink"], "href"), f"#{pid}")
    inst.append(prop)  # moved into schema order (before boundedBy) on write
    return True


def enhance_semantics(input_path: str, output_path: str, *, add_ids: bool = True,
                      classify: bool = True, aggregate: bool = True,
                      overwrite_ids: bool = False) -> SemanticReport:
    """Apply the easy-tier semantic fixes and write the result.

    overwrite_ids: when False (default), elements that already carry a
    gml:id (including old opaque UUID-style ones) are left untouched; when
    True, they're replaced with the readable scheme too.
    """
    parser = etree.XMLParser(huge_tree=True, remove_blank_text=False)
    tree = etree.parse(input_path, parser)
    root = tree.getroot()
    report = SemanticReport()
    counters: dict = defaultdict(int)

    # 1) ids on every required element except BuildingInstallation (below).
    if add_ids:
        for el in root.iter():
            ln = localname(el)
            if ln in _ID_REQUIRED_GENERAL:
                _assign_id(el, ln, counters, report, overwrite_ids=overwrite_ids)

    # 2) installation semantics. Ids are always assigned here regardless of
    # add_ids: classification/function/type/lod3Geometry below all need an
    # installation id to reference, even on an --no-ids run.
    feature_eave, building_eave = compute_eaves(root) if classify else ({}, {})
    roof_windows = roof_window_centres(root) if classify else {}
    for inst in root.iter(q(BLDG, "BuildingInstallation")):
        inst_id = _assign_id(inst, "BuildingInstallation", counters, report,
                             overwrite_ids=overwrite_ids)
        if classify:
            ext = _z_extent(inst)
            mid = (ext[0] + ext[1]) / 2 if ext else None
            eave = eave_for(inst, feature_eave, building_eave)
            span = _horizontal_span(inst)
            kind = classify_installation(inst, eave, mid, span)
            if kind is None and classify_installation(inst, eave, mid) == "chimney":
                report.too_large_for_chimney.append(inst_id)
            elif kind == "chimney" and _covers_roof_window(inst, roof_windows):
                kind = None
                report.on_roof_window.append(inst_id)
        else:
            kind = None
        report.classified["unknown" if kind is None else kind] += 1

        if kind is not None:
            if not _has_child(inst, "function"):
                _add_function(inst, FUNCTION_CODES[kind])
                report.functions_added += 1
            has_type = any(a.get("name") == "type" for a in inst.iter(q(GEN, "stringAttribute")))
            if not has_type:
                _add_string_attribute(inst, "type", kind)
                report.types_added += 1

        if aggregate and not _has_child(inst, "lod3Geometry"):
            if _add_lod3_geometry(inst):
                report.lod3geometry_added += 1

    sort_building_properties(root)
    tree.write(output_path, xml_declaration=True, encoding="utf-8")
    return report
