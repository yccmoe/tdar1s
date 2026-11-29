// 결과 포맷팅 (천 단위 콤마 + 깔끔한 소수점 처리)
function formatResult(result: number): string {
  const rounded = Math.round(result * 10) / 10;
  return rounded.toLocaleString("en-US", {
    minimumFractionDigits: Math.abs(rounded) < 1000 ? 1 : 0,
    maximumFractionDigits: 1,
  });
}

// celc.go 포팅 + 다중/괄호 연산 지원
export function evaluateExpression(rawExpr: string): string {
  let expr = rawExpr
    .replace(/[\s,]/g, "")
    .replace(/[xX]/g, "*");

  if (!expr) throw new Error("빈 수식");

  // 퍼센트(%) 기호를 '/100'으로 치환
  expr = expr.replace(/(\d+(?:\.\d+)?)%/g, "($1/100)");

  // 숫자, 사칙연산, 괄호, 소수점 외 위험한 문자 차단
  if (!/^[0-9+\-*/().]+$/.test(expr)) {
    throw new Error("허용되지 않은 문자");
  }

  const result = new Function(`return (${expr})`)();
  if (typeof result !== "number" || !Number.isFinite(result)) {
    throw new Error("계산 불가");
  }

  return formatResult(result);
}