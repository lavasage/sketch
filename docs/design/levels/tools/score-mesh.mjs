/** 结构步骤按网格读数判分，米制尺寸和原模型拓扑不依赖视角。 */

export function profileDifference(mesh, target) {
  if (
    !mesh?.profile ||
    !Array.isArray(target) ||
    target.length < 2 ||
    target.length !== mesh.profile.length
  ) {
    return null;
  }
  const deltas = target.map((radius, index) => mesh.profile[index] - radius);
  const sample = deltas.reduce(
    (worst, delta, index) => (Math.abs(delta) > Math.abs(deltas[worst]) ? index : worst),
    0,
  );
  return { sample, heightFraction: sample / (deltas.length - 1), delta: deltas[sample] };
}

export function meshQuantity(name, term, object) {
  if (name === "mesh.profile") {
    const difference = profileDifference(object.mesh, term.profile);
    return difference === null ? NaN : Math.abs(difference.delta);
  }
  if (name === "mesh.vertexCount") return object.mesh?.vertexCount ?? NaN;
  if (name === "mesh.bevelled") return object.mesh ? Number(object.mesh.bevelled) : NaN;
  if (name === "mesh.smooth") return object.mesh ? Number(object.mesh.smooth) : NaN;
  if (name === "mesh.dimensions") {
    if (!object.dimensions) return NaN;
    if (term.dimensions) {
      return Math.max(
        ...object.dimensions.map((value, index) => Math.abs(value - term.dimensions[index])),
      );
    }
    return object.dimensions[["x", "y", "z"].indexOf(term.axis)] ?? NaN;
  }
  throw new Error(`未知可判分量 ${name}`);
}
