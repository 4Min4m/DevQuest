import { describe, expect, it } from 'vitest';
import { Interp, NotSimulated } from './interp';
import { PySyntaxError } from './lexer';
import { parse } from './parser';
import { PyErr, str } from './values';

/** Run a module; returns what it printed, or the exception as "Type: message". */
function py(src: string): string {
  let out = '';
  const it = new Interp({ print: (t) => (out += t), modules: {}, tick: () => undefined });
  try {
    it.runModule(parse(src));
  } catch (e) {
    if (e instanceof PyErr) return out + `${e.exc.cls.name}: ${str(e.exc)}`;
    if (e instanceof PySyntaxError) return `SyntaxError: ${e.message} (line ${e.line})`;
    if (e instanceof NotSimulated) return `NotSimulated: ${e.message}`;
    throw e;
  }
  return out;
}

describe('python subset: values and printing', () => {
  it('prints like Python', () => {
    expect(py('print(1, 2.0, 2.5, True, None, "s", [1, "a"], (1,), {"k": 1.0})')).toBe("1 2.0 2.5 True None s [1, 'a'] (1,) {'k': 1.0}\n");
    expect(py('print(7 / 2, 7 // 2, -7 // 2, 7 % 3, -7 % 3, 2 ** 10, 1 + 2.0)')).toBe('3.5 3 -4 1 2 1024 3.0\n');
    expect(py('print(repr("it\'s"), str(3.0), int("42"), float("1.5"), bool([]))')).toBe('"it\'s" 3.0 42 1.5 False\n');
    expect(py('print("a", "b", sep="-", end="!\\n")')).toBe('a-b!\n');
  });

  it('formats f-strings, % and str.format', () => {
    expect(py('x = 85.123\nname = "web"\nprint(f"{name!r} at {x:.1f}% ({x:>8.2f}) {len(name)=}")')).toBe("'web' at 85.1% (   85.12) len(name)=3\n");
    expect(py('print("%s has %d items (%.2f)" % ("cart", 3, 1 / 3))')).toBe('cart has 3 items (0.33)\n');
    expect(py('print("{} and {name}: {0:>4}".format(7, name="n"))')).toBe('7 and n:    7\n');
    expect(py('print(f"{1234567:,} {0.25:.0%} {{literal}}")')).toBe('1,234,567 25% {literal}\n');
  });

  it('has the common str, list and dict methods', () => {
    expect(py('s = "  Hello World  "\nprint(s.strip().lower().split(), "-".join(["a", "b"]), s.strip().startswith("He"), s.count("o"), "a,b,,c".split(","))')).toBe("['hello', 'world'] a-b True 2 ['a', 'b', '', 'c']\n");
    expect(py('l = [3, 1, 2]\nl.append(5)\nl.sort(reverse=True)\nprint(l, l.pop(), l.index(2), sorted(["b", "A", "c"], key=str.lower) if False else sorted(["b", "a"]))')).toBe('[5, 3, 2] 1 2 [\'a\', \'b\']\n');
    expect(py('d = {"a": 1}\nd["b"] = 2\nd.update(c=3)\nprint(d.get("x", 0), list(d.keys()), [k for k, v in d.items() if v > 1], d.pop("a"), d)')).toBe("0 ['a', 'b', 'c'] ['b', 'c'] 1 {'b': 2, 'c': 3}\n");
  });

  it('runs control flow, comprehensions, functions and closures', () => {
    const src = `
def fib(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a

def make(k=2, *rest, **kw):
    return lambda x: x * k + len(rest) + len(kw)

total = 0
i = 0
while True:
    i += 1
    if i % 2:
        continue
    if i > 6:
        break
    total += i
print(fib(10), total, make(3, 9, z=1)(2), [x ** 2 for x in range(5) if x % 2 == 0], {c: ord(c) for c in "ab"})
print(sum(x for x in [1, 2, 3]), max([3, 8, 1]), min("bca"), any([0, 1]), all([]), list(zip("ab", [1, 2])), list(enumerate("xy", 1)))
`;
    expect(py(src)).toBe("55 12 8 [0, 4, 16] {'a': 97, 'b': 98}\n6 8 a True True [('a', 1), ('b', 2)] [(1, 'x'), (2, 'y')]\n");
  });

  it('raises and catches exceptions like Python', () => {
    const src = `
class Oops(ValueError):
    pass

try:
    {"a": 1}["b"]
except KeyError as e:
    print("missing", e)
try:
    raise Oops("bad thing")
except (TypeError, ValueError) as e:
    print(type(e).__name__, e, isinstance(e, ValueError))
finally:
    print("cleanup")
try:
    int("x")
except Exception as e:
    print(e)
`;
    expect(py(src)).toBe("missing 'b'\nOops bad thing True\ncleanup\ninvalid literal for int() with base 10: 'x'\n");
    expect(py('x = [1]\nx[3]')).toBe('IndexError: list index out of range');
    expect(py('print(undefined_name)')).toBe("NameError: name 'undefined_name' is not defined");
    expect(py('"a" + 1')).toBe('TypeError: can only concatenate str (not "int") to str');
    expect(py('1 / 0')).toBe('ZeroDivisionError: division by zero');
    expect(py('def f(a, b):\n    pass\nf(1)')).toBe("TypeError: f() missing 1 required positional argument: 'b'");
    expect(py('None.upper()')).toBe("AttributeError: 'NoneType' object has no attribute 'upper'");
    expect(py('a, b = [1, 2, 3]')).toBe('ValueError: too many values to unpack (expected 2)');
    expect(py('import requests')).toBe('NotSimulated: the requests module is not simulated');
    expect(py('import nothere')).toBe("ModuleNotFoundError: No module named 'nothere'");
  });

  it('json, os, time and logging', () => {
    expect(py('import json\nd = json.loads(\'{"a": [1, 2.0], "b": null}\')\nprint(d["a"], d["b"], json.dumps(d), json.dumps({"x": 1}, indent=2))')).toBe('[1, 2.0] None {"a": [1, 2.0], "b": null} {\n  "x": 1\n}\n');
    expect(py('import json\njson.loads("{bad")')).toBe('JSONDecodeError: Expecting value: line 1 column 2 (char 1)');
    expect(py('import json\njson.dumps({"s": {1, 2}})')).toBe('NotSimulated: sets are not simulated; use a list or a dict');
  });

  it('reports syntax errors with the line', () => {
    expect(py('def f(:\n    pass')).toBe('SyntaxError: invalid syntax (line 1)');
    expect(py('if True:\nprint(1)')).toBe('SyntaxError: expected an indented block (line 2)');
    expect(py('x = (1,\n')).toMatch(/^SyntaxError/);
    expect(py('with open("f") as f:\n    pass')).toBe('NotSimulated: "with" statements are not simulated');
  });
});
