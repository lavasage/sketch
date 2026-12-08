"""网格的尺寸、轮廓半径和可见倒角证据。数值按物体局部轴计。"""

import math
from collections import defaultdict

PROFILE_SLICES = 17
EPSILON = 1e-9


def radial_profile(vertices, edges):
    if not vertices:
        return [0.0] * PROFILE_SLICES
    columns = tuple(zip(*vertices))
    center_x = (min(columns[0]) + max(columns[0])) / 2
    center_y = (min(columns[1]) + max(columns[1])) / 2
    min_z, max_z = min(columns[2]), max(columns[2])
    step = (max_z - min_z) / (PROFILE_SLICES - 1)

    def radius(x, y):
        return math.hypot(x - center_x, y - center_y)

    if step <= EPSILON:
        return [max(radius(x, y) for x, y, _ in vertices)] * PROFILE_SLICES
    profile = [0.0] * PROFILE_SLICES
    for x, y, z in vertices:
        index = round((z - min_z) / step)
        if abs(min_z + index * step - z) <= EPSILON:
            profile[index] = max(profile[index], radius(x, y))
    for a, b in edges:
        p, q = sorted((vertices[a], vertices[b]), key=lambda vertex: vertex[2])
        dz = q[2] - p[2]
        if dz <= EPSILON:
            continue
        first = max(0, math.ceil((p[2] - min_z - EPSILON) / step))
        last = min(PROFILE_SLICES - 1, math.floor((q[2] - min_z + EPSILON) / step))
        for index in range(first, last + 1):
            t = (min_z + index * step - p[2]) / dz
            value = radius(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
            profile[index] = max(profile[index], value)
    return [round(value, 6) for value in profile]


def has_chamfer(mesh, scale=(1.0, 1.0, 1.0)):
    """方体倒角后的斜面连通带应夹在两个互相垂直的主面之间（支持非均匀对象缩放后的真实法线）。"""
    if len(mesh.polygons) <= 6:
        return False
    inv_scale = tuple(1.0 / abs(s) if abs(s) > EPSILON else 1.0 for s in scale)
    axis_by_face = {}
    edge_faces = defaultdict(list)
    for face in mesh.polygons:
        raw = tuple(abs(n) * inv for n, inv in zip(face.normal, inv_scale))
        length = math.sqrt(sum(v * v for v in raw))
        normal = tuple(v / length for v in raw) if length > EPSILON else tuple(abs(v) for v in face.normal)
        axis = max(range(3), key=normal.__getitem__)
        axis_by_face[face.index] = axis if normal[axis] > 0.99 else None
        vertices = tuple(face.vertices)
        for a, b in zip(vertices, vertices[1:] + vertices[:1]):
            edge_faces[tuple(sorted((a, b)))].append(face.index)
    adjacent = defaultdict(set)
    for faces in edge_faces.values():
        if len(faces) == 2:
            a, b = faces
            adjacent[a].add(b)
            adjacent[b].add(a)
    visited = set()
    for start, axis in axis_by_face.items():
        if axis is not None or start in visited:
            continue
        pending = [start]
        visited.add(start)
        axes = set()
        while pending:
            face = pending.pop()
            for neighbor in adjacent[face]:
                normal_axis = axis_by_face[neighbor]
                if normal_axis is not None:
                    axes.add(normal_axis)
                elif neighbor not in visited:
                    visited.add(neighbor)
                    pending.append(neighbor)
            if len(axes) >= 2:
                return True
    return False


def _face_normal(pts):
    nx = ny = nz = 0.0
    count = len(pts)
    for i in range(count):
        x1, y1, z1 = pts[i]
        x2, y2, z2 = pts[(i + 1) % count]
        nx += (y1 - y2) * (z1 + z2)
        ny += (z1 - z2) * (x1 + x2)
        nz += (x1 - x2) * (y1 + y2)
    length = math.sqrt(nx * nx + ny * ny + nz * nz)
    if length <= EPSILON:
        return None
    return (nx / length, ny / length, nz / length)


def has_left_spine(mesh, vertices):
    """A slope along most of Y at the upper-left edge, with a visible cut into both faces."""
    if not vertices or not mesh.polygons:
        return False
    xs, ys, zs = zip(*vertices)
    left, top = min(xs), max(zs)
    length = max(ys) - min(ys)
    if length <= EPSILON:
        return False

    slanted = {}
    edge_faces = defaultdict(list)
    for idx, face in enumerate(mesh.polygons):
        pts = [vertices[v] for v in face.vertices]
        normal = _face_normal(pts)
        if normal is None or max(abs(c) for c in normal) > 0.99:
            continue
        fy = [p[1] for p in pts]
        if max(fy) - min(fy) < 0.7 * length:
            return False
        slanted[idx] = pts
        verts = tuple(face.vertices)
        for a, b in zip(verts, verts[1:] + verts[:1]):
            edge_faces[tuple(sorted((a, b)))].append(idx)

    if not slanted:
        return False

    adjacent = defaultdict(set)
    for faces in edge_faces.values():
        if len(faces) == 2:
            a, b = faces
            adjacent[a].add(b)
            adjacent[b].add(a)

    # All slanted faces must form one connected bevel strip along the upper-left edge.
    start = next(iter(slanted))
    visited = {start}
    pending = [start]
    while pending:
        curr = pending.pop()
        for neighbor in adjacent[curr]:
            if neighbor not in visited:
                visited.add(neighbor)
                pending.append(neighbor)
    if len(visited) != len(slanted):
        return False

    strip_pts = [p for pts in slanted.values() for p in pts]
    sx = [p[0] for p in strip_pts]
    sz = [p[2] for p in strip_pts]
    return (
        abs(min(sx) - left) <= 0.0001
        and abs(max(sz) - top) <= 0.0001
        and 0.002 <= max(sx) - min(sx) <= 0.02
        and 0.002 <= max(sz) - min(sz) <= 0.02
    )


def has_recessed_rim(vertices, profile):
    if not vertices:
        return False
    xs, ys, zs = zip(*vertices)
    cx = (min(xs) + max(xs)) / 2
    cy = (min(ys) + max(ys)) / 2
    top = max(zs)
    outer = profile[-1]
    samples = [(math.hypot(x - cx, y - cy), top - z) for x, y, z in vertices]
    inner = [radius for radius, depth in samples
             if depth < 0.0001 and 0.35 * outer <= radius <= outer - 0.003]
    if len(inner) < 3:
        return False
    opening = max(inner)
    return sum(radius <= opening + 0.001 and 0.008 <= depth <= 0.05
               for radius, depth in samples) >= 3


def mesh_readback(obj, scale):
    mesh = obj.data
    scaled_vertices = [
        tuple(float(coord) * abs(axis) for coord, axis in zip(vertex.co, scale))
        for vertex in mesh.vertices
    ]
    modifier = any(item.type == "BEVEL" and item.show_viewport and item.width > 0
                   for item in obj.modifiers)
    profile = radial_profile(scaled_vertices, (edge.vertices for edge in mesh.edges))
    return {
        "vertexCount": len(mesh.vertices),
        "faceCount": len(mesh.polygons),
        "profile": profile,
        "bevelled": bool(modifier or has_chamfer(mesh, scale)),
        "leftSpine": has_left_spine(mesh, scaled_vertices),
        "recessedRim": has_recessed_rim(scaled_vertices, profile),
        # 右键「平滑着色」会把每个面的 use_smooth 打开。有一个面还是平的，就不算收尾完成。
        "smooth": bool(mesh.polygons) and all(polygon.use_smooth for polygon in mesh.polygons),
    }
