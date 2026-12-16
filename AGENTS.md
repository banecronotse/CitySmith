# Notes for contributors and coding agents

Short rules for anyone (human or automated) changing this repository.
The README explains what CitySmith does, `docs/METHODOLOGY.md` how each
command works and `docs/DESIGN.md` why it is built this way.

## Setup and tests

```bash
pip install -e ".[dev]"
pytest -q            # the whole suite runs in a few seconds
ruff check src tests # line length 100
```

Without installing, `PYTHONPATH=src pytest -q` works too. CI runs the
tests on Python 3.10 to 3.13 (`.github/workflows/tests.yml`); keep code
compatible with 3.10.

## Layout

- `src/citysmith/cli.py`: the `citysmith` command and its subcommands.
- `core.py` (LOD derivation, `inspect`), `semantics.py`, `crop.py`,
  `merge.py`, `cityjson.py`, `schema.py`, `citydoctor.py`: one module per
  capability. `citygml.py` holds namespaces and XML helpers, `geometry.py`
  pure numeric helpers.
- `src/citysmith/data/`: bundled CityGML 2.0 XML schemas.
- `studio/`: optional browser 3D viewer (JavaScript, Three.js, Vite),
  independent of the Python package and not shipped to PyPI. Its own
  tests run with `npm test` in that folder; CI runs them too.
- `tests/test_smoke.py`: all tests. Small fixture files live in `tests/`
  and its subfolders; `tests/README.md` says where they come from.

## Rules

- **Only one runtime dependency: `lxml`.** No numpy, shapely or similar;
  geometry is plain Python. A new dependency needs a strong reason.
- **The input file is never modified.** Every command writes a new file.
- **CityGML 2.0, Building module only.** Other modules are passed through
  untouched, not interpreted.
- **Report, do not guess.** When data is ambiguous, say so in the report
  instead of inventing values. New attributes and ids follow the existing
  conventions in `semantics.py`.
- **Outputs stay schema valid.** A change that writes CityGML gets a test
  that runs the output through `schema.py`.
- **Every behaviour change gets a test** and a line in `CHANGELOG.md`
  under "Unreleased".
- Large real datasets are not committed. Fixtures stay small and must be
  data that may be redistributed.

## Releases

Bump `version` in `pyproject.toml`, move the CHANGELOG entries under the
new version, then push a tag `vX.Y.Z`. `.github/workflows/release.yml`
tests, builds and publishes to PyPI. A version number cannot be reused on
PyPI. Images in the README use absolute `raw.githubusercontent.com` URLs
so they also show on PyPI.
