"""杯体与素材库共用的旋转曲面网格。"""

import math

GLASS_PROFILE = (
    (0.0, 0.0), (0.0, 0.034), (0.003, 0.037), (0.117, 0.044),
    (0.120, 0.044), (0.120, 0.040), (0.117, 0.040), (0.012, 0.033),
    (0.010, 0.031), (0.010, 0.0),
)


def lathe_geometry(profile, count=48):
    vertices, rings, faces, smooth = [], [], [], []
    for height, radius in profile:
        start = len(vertices)
        if radius == 0:
            vertices.append((0, 0, height))
            rings.append([start])
        else:
            vertices.extend((radius * math.cos(i * math.tau / count),
                             radius * math.sin(i * math.tau / count), height)
                            for i in range(count))
            rings.append(list(range(start, start + count)))
    for low, high in zip(rings, rings[1:]):
        for index in range(count):
            successor = (index + 1) % count
            if len(low) == 1:
                face = (low[0], high[successor], high[index])
            elif len(high) == 1:
                face = (low[index], low[successor], high[0])
            else:
                face = (low[index], low[successor], high[successor], high[index])
            faces.append(face)
            smooth.append(len(low) > 1 and len(high) > 1)
    return vertices, faces, smooth
