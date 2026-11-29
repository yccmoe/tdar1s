// 결과 포맷팅 (천 단위 콤마 + 깔끔한 소수점 처리)
function formatResult(result: number): string {
  const rounded = Math.round(result * 10) / 10;
  return rounded.toLocaleString("en-US", {
    minimumFractionDigits: Math.abs(rounded) < 1000 ? 1 : 0,
    maximumFractionDigits: 1,
  });
}

// eval / new Function 없이 동작하는 순수 사칙연산 파서 (Cloudflare Workers 완벽 호환)
function calculateSafe(expr: string): number {
  let pos = 0;

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < expr.length && (expr[pos] === "+" || expr[pos] === "-")) {
      const op = expr[pos++];
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < expr.length && (expr[pos] === "*" || expr[pos] === "/")) {
      const op = expr[pos++];
      const right = parseFactor();
      if (op === "/" && right === 0) throw new Error("0으로 나눌 수 없음");
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function parseFactor(): number {
    if (expr[pos] === "+") {
      pos++;
      return parseFactor();
    }
    if (expr[pos] === "-") {
      pos++;
      return -parseFactor();
    }
    if (expr[pos] === "(") {
      pos++;
      const val = parseExpression();
      if (expr[pos] !== ")") throw new Error("괄호 불일치");
      pos++;
      return val;
    }
    const start = pos;
    while (pos < expr.length && /[0-9.]/.test(expr[pos])) {
      pos++;
    }
    if (start === pos) throw new Error("숫자 오류");
    const num = Number(expr.slice(start, pos));
    if (Number.isNaN(num)) throw new Error("숫자 변환 오류");
    return num;
  }

  const result = parseExpression();
  if (pos !== expr.length) throw new Error("잘못된 수식 구조");
  return result;
}

// celc.go 포팅 + 다중/괄호/퍼센트 연산 지원
export function evaluateExpression(rawExpr: string): string {
  let expr = rawExpr
    .replace(/[\s,]/g, "")
    .replace(/[xX]/g, "*");

  if (!expr) throw new Error("빈 수식");

  // 퍼센트(%) 기호를 '/100'으로 치환 (예: 50000*10% -> 50000*(10/100))
  expr = expr.replace(/(\d+(?:\.\d+)?)%/g, "($1/100)");

  if (!/^[0-9+\-*/().]+$/.test(expr)) {
    throw new Error("허용되지 않은 문자");
  }

  const result = calculateSafe(expr);
  if (!Number.isFinite(result)) {
    throw new Error("계산 불가");
  }

  return formatResult(result);
}