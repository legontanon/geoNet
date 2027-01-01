"""Object-store content checks: every stored JSON parses, is named right, and every id it references exists."""
import json
import re
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))

import mesh_check  # noqa: E402
from server import OBJECT_KINDS, LEVEL_SLOTS  # noqa: E402

LEVELS = REPO / "static" / "levels"
TOPOLOGY_JS = REPO / "static" / "js" / "topology.js"
REGISTRIES_JS = REPO / "static" / "js" / "factory_registries.js"

# Known-incomplete meshes kept as work in progress. Remove an entry once the mesh closes
# (the test fails if an allowlisted mesh starts passing, so the list can't go stale).
WIP_MESHES = {"fantasma_copy", "unskinned_icoplus"}
SUPPORTED_MESH_FORMATS = {"polygons", "voxels", "mesh_edit"}


def is_generated(path: Path) -> bool:
    return path.name.endswith("_preview.json")  # factory previews, gitignored


def load_store() -> dict[str, dict[str, dict]]:
    store = {}
    for kind in OBJECT_KINDS:
        store[kind] = {}
        for f in sorted((LEVELS / kind).glob("*.json")):
            if not is_generated(f):
                store[kind][f.stem] = json.loads(f.read_text(encoding="utf-8"))
    return store


def preset_mesh_ids() -> set[str]:
    src = TOPOLOGY_JS.read_text(encoding="utf-8")
    return set(re.findall(r"^\s+(\w+):\s+\{\s*id: '", src, re.M))


def marker_ids() -> set[str]:
    src = REGISTRIES_JS.read_text(encoding="utf-8")
    block = src.split("export const STARTPOINT_MARKERS", 1)[1].split("};", 1)[0]
    return set(re.findall(r"^\s+(\w+):\s+\{", block, re.M))


class ContentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = load_store()
        cls.presets = preset_mesh_ids()
        cls.markers = marker_ids()
        cls.mesh_ids = cls.presets | set(cls.store["meshes"])

    def test_registries_parsed(self):
        self.assertGreaterEqual(len(self.presets), 20)
        self.assertIn("geo_180", self.presets)
        self.assertIn("octahedron", self.markers)

    def test_id_and_kind_match_location(self):
        for kind, objs in self.store.items():
            for stem, obj in objs.items():
                with self.subTest(f"{kind}/{stem}"):
                    self.assertEqual(obj.get("id"), stem)
                    self.assertEqual(obj.get("kind"), OBJECT_KINDS[kind])

    def assertRef(self, kind, ref_id, where):
        self.assertIn(ref_id, self.store[kind], f"{where} -> missing {kind}/{ref_id}")

    def assertMesh(self, mesh_id, where):
        self.assertIn(mesh_id, self.mesh_ids, f"{where} -> missing mesh {mesh_id}")

    def test_level_references(self):
        for lid, lvl in self.store["levels"].items():
            for slot, kind in LEVEL_SLOTS.items():
                val = lvl.get(slot)
                with self.subTest(level=lid, slot=slot):
                    self.assertIsNotNone(val, "slot missing")
                    if isinstance(val, str):
                        self.assertRef(kind, val, f"levels/{lid}")
                    elif slot == "board":
                        self.assertMesh(val.get("meshId"), f"levels/{lid} inline board")
            if "factoryId" in lvl:
                self.assertRef("level_factories", lvl["factoryId"], f"levels/{lid}")

    def test_board_references(self):
        for bid, board in self.store["boards"].items():
            with self.subTest(board=bid):
                self.assertMesh(board.get("meshId"), f"boards/{bid}")

    def test_mesh_edit_bases(self):
        for mid, mesh in self.store["meshes"].items():
            if mesh.get("format") == "mesh_edit":
                with self.subTest(mesh=mid):
                    self.assertMesh(mesh.get("baseMesh"), f"meshes/{mid}")

    def test_factory_references(self):
        for fid, fac in self.store["level_factories"].items():
            with self.subTest(factory=fid):
                self.assertMesh(fac.get("meshId"), f"level_factories/{fid}")
                marker = fac.get("startPoint", {}).get("markerMeshId")
                if marker:
                    self.assertTrue(marker in self.markers or marker in self.mesh_ids, f"marker {marker}")
                for slot, ref in fac.get("runtime", {}).get("params", {}).items():
                    if slot in LEVEL_SLOTS:
                        self.assertRef(LEVEL_SLOTS[slot], ref, f"level_factories/{fid}")

    def test_palette_and_thing_references(self):
        for pid, pal in self.store["palettes"].items():
            with self.subTest(palette=pid):
                for mat in pal.get("slots", {}).values():
                    self.assertRef("materials", mat, f"palettes/{pid}")
                # `default` names a slot, not a material
                self.assertIn(pal.get("default"), pal.get("slots", {}))
        for tid, thing in self.store["things"].items():
            with self.subTest(thing=tid):
                self.assertMesh(thing["meshId"], f"things/{tid}")
                self.assertRef("palettes", thing["paletteId"], f"things/{tid}")
                mesh_sets = self.store["meshes"].get(thing["meshId"], {}).get("namedSets", {})
                for ns, mat in thing.get("assignments", {}).items():
                    self.assertIn(ns, mesh_sets, f"things/{tid} assigns unknown NamedSet {ns}")
                    self.assertRef("materials", mat, f"things/{tid}")

    def test_mesh_formats_supported(self):
        for mid, mesh in self.store["meshes"].items():
            with self.subTest(mesh=mid):
                self.assertIn(mesh.get("format"), SUPPORTED_MESH_FORMATS)

    def test_polygon_meshes_are_closed_manifolds(self):
        for mid, mesh in self.store["meshes"].items():
            if mesh.get("format") != "polygons":
                continue
            with self.subTest(mesh=mid):
                rep = mesh_check.check(mesh)
                if mid in WIP_MESHES:
                    self.assertFalse(rep["ok"], f"{mid} now passes; drop it from WIP_MESHES")
                else:
                    self.assertTrue(rep["ok"], {k: v for k, v in rep.items() if k != "sides"})

    def test_named_sets_index_valid_vertices(self):
        for mid, mesh in self.store["meshes"].items():
            if mesh.get("format") != "polygons":
                continue
            n = len(mesh.get("vertices", []))
            for name, faces in (mesh.get("namedSets") or {}).items():
                with self.subTest(mesh=mid, namedSet=name):
                    self.assertTrue(all(isinstance(i, int) and 0 <= i < n for i in faces))


if __name__ == "__main__":
    unittest.main()
