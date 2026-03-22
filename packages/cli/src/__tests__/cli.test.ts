import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const ROOT = resolve(__dirname, '..', '..', '..', '..');
const CLI = resolve(ROOT, 'packages', 'cli', 'src', 'index.ts');
const FIXTURES = resolve(ROOT, 'fixtures');

const NODE_PATH = resolve(process.env.HOME ?? '', '.nvm/versions/node/v22.22.1/bin');
const PATH_ENV = `${NODE_PATH}:${process.env.PATH}`;

function run(...args: string[]): string {
  return execFileSync('npx', ['tsx', CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    env: { ...process.env, PATH: PATH_ENV },
    timeout: 30_000,
  }).trim();
}

describe('hwp read', () => {
  it('should output text content with --format text', () => {
    const output = run('read', `${FIXTURES}/simple.hwpx`, '--format', 'text');
    expect(output).toContain('안녕하세요. 이것은 테스트 문서입니다.');
    expect(output).toContain('This is a test document for hwp-cli.');
    expect(output).toContain('세 번째 문단입니다.');
  });

  it('should output valid JSON with --format json', () => {
    const output = run('read', `${FIXTURES}/simple.hwpx`, '--format', 'json');
    const parsed = JSON.parse(output);
    expect(parsed).toHaveProperty('meta');
    expect(parsed).toHaveProperty('sections');
    expect(parsed.sections).toBeInstanceOf(Array);
    expect(parsed.sections.length).toBeGreaterThan(0);
    // Should have paragraphs with runs containing the text
    const section = parsed.sections[0];
    expect(section.paragraphs).toBeInstanceOf(Array);
    const allText = section.paragraphs
      .flatMap((p: { runs: { text: string }[] }) => p.runs.map((r) => r.text))
      .join(' ');
    expect(allText).toContain('안녕하세요');
  });
});

describe('hwp info', () => {
  it('should display metadata for simple.hwpx', () => {
    const output = run('info', `${FIXTURES}/simple.hwpx`);
    expect(output).toMatch(/Format:\s*hwpx/);
    expect(output).toMatch(/Sections:\s*\d+/);
    expect(output).toMatch(/Paragraphs:\s*\d+/);
  });
});

describe('hwp structure', () => {
  it('should display document tree for simple.hwpx', () => {
    const output = run('structure', `${FIXTURES}/simple.hwpx`);
    expect(output).toContain('Document');
    expect(output).toContain('Section');
    expect(output).toContain('Paragraph');
  });
});

describe('hwp table read', () => {
  it('should output table in markdown format', () => {
    const output = run('table', 'read', `${FIXTURES}/tables.hwpx`, '--table', '0');
    // Should contain header cells
    expect(output).toContain('이름');
    expect(output).toContain('나이');
    expect(output).toContain('직업');
    // Should contain data cells
    expect(output).toContain('홍길동');
    expect(output).toContain('30');
    expect(output).toContain('개발자');
    // Should have markdown separator
    expect(output).toContain('---');
  });

  it('should output table in json format', () => {
    const output = run('table', 'read', `${FIXTURES}/tables.hwpx`, '--table', '0', '--format', 'json');
    const parsed = JSON.parse(output);
    expect(parsed).toBeInstanceOf(Array);
    expect(parsed.length).toBe(3); // 3 rows
    expect(parsed[0]).toEqual(['이름', '나이', '직업']);
    expect(parsed[1]).toEqual(['홍길동', '30', '개발자']);
  });
});

describe('hwp --help', () => {
  it('should display help text', () => {
    const output = run('--help');
    expect(output).toContain('hwp');
    expect(output).toContain('read');
    expect(output).toContain('text');
    expect(output).toContain('table');
    expect(output).toContain('image');
    expect(output).toContain('convert');
  });
});
