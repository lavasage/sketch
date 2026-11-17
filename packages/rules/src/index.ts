import type { LightType, Scene } from "@sketch/scene-schema";

export type CameraAspect = keyof Scene["cameras"] | "16:9" | "9:16";

export function countObjects(scene: Scene): number {
  return Object.keys(scene.objects).length;
}

export function distinctPrimitiveTypes(scene: Scene): number {
  return new Set(
    Object.values(scene.objects)
      .filter((object) => object.kind === "primitive")
      .map((object) => object.primitive.type),
  ).size;
}

export function countLights(scene: Scene): number {
  return Object.keys(scene.lights).length;
}

export function hasLightType(scene: Scene, type: LightType): boolean {
  return Object.values(scene.lights).some((light) => light.type === type);
}

export function hasCamera(scene: Scene, aspect: CameraAspect): boolean {
  switch (aspect) {
    case "landscape":
    case "16:9":
      return scene.cameras.landscape.bookmarks.length > 0;
    case "portrait":
    case "9:16":
      return scene.cameras.portrait.bookmarks.length > 0;
  }
  throw new TypeError("Unsupported camera aspect");
}

export type CountFunction = "countObjects" | "distinctPrimitiveTypes" | "countLights";
export type NumericOperand = number | { fn: CountFunction };
export type Predicate =
  { fn: "hasLightType"; args: [LightType] } | { fn: "hasCamera"; args: [CameraAspect] };

export type Comparison = "eq" | "ne" | "gte" | "gt" | "lte" | "lt";

export type RuleExpression =
  | Predicate
  | { op: Comparison; left: NumericOperand; right: NumericOperand }
  | { op: "and" | "or"; args: [RuleExpression, ...RuleExpression[]] }
  | { op: "not"; arg: RuleExpression };

export interface Rule {
  id: string;
  label: string;
  expr: RuleExpression;
}

function readOperand(operand: NumericOperand, scene: Scene): number {
  if (typeof operand === "number" && Number.isFinite(operand)) return operand;
  if (typeof operand === "object" && operand !== null) {
    switch (operand.fn) {
      case "countObjects":
        return countObjects(scene);
      case "distinctPrimitiveTypes":
        return distinctPrimitiveTypes(scene);
      case "countLights":
        return countLights(scene);
    }
  }
  throw new TypeError("Expected a finite number or a supported count function");
}

function compare(op: Comparison, left: number, right: number): boolean {
  switch (op) {
    case "eq":
      return left === right;
    case "ne":
      return left !== right;
    case "gte":
      return left >= right;
    case "gt":
      return left > right;
    case "lte":
      return left <= right;
    case "lt":
      return left < right;
  }
  throw new TypeError("Unsupported comparison");
}

function evaluate(expression: RuleExpression, scene: Scene): boolean {
  if ("fn" in expression) {
    switch (expression.fn) {
      case "hasLightType":
        return hasLightType(scene, expression.args[0]);
      case "hasCamera":
        return hasCamera(scene, expression.args[0]);
    }
    throw new TypeError("Unsupported predicate");
  }

  switch (expression.op) {
    case "and":
      return expression.args.every((item) => evaluate(item, scene));
    case "or":
      return expression.args.some((item) => evaluate(item, scene));
    case "not":
      return !evaluate(expression.arg, scene);
    default:
      return compare(
        expression.op,
        readOperand(expression.left, scene),
        readOperand(expression.right, scene),
      );
  }
}

export function evaluateRule(rule: Rule, scene: Scene): boolean {
  return evaluate(rule.expr, scene);
}
