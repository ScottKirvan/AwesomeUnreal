import { describe, expect, it } from 'vitest';
import {
  extractFirstReadmeImage,
  renderSanitizedReadme,
  rewriteRelativeReadmeUrls,
} from '../src/lib/readmeHtml.js';

describe('rewriteRelativeReadmeUrls', () => {
  it('rewrites relative markdown and html image URLs to raw.githubusercontent.com', () => {
    const md = `
![Demo](./docs/demo.png)
<img src="assets/banner.webp" alt="Banner" />
![External](https://example.com/pic.png)
`;
    const out = rewriteRelativeReadmeUrls(md, 'Foo', 'Bar', 'main');
    expect(out).toContain('![Demo](https://raw.githubusercontent.com/Foo/Bar/main/docs/demo.png)');
    expect(out).toContain(
      '<img src="https://raw.githubusercontent.com/Foo/Bar/main/assets/banner.webp"',
    );
    expect(out).toContain('![External](https://example.com/pic.png)');
  });

  it('resolves ./ and ../ segments in relative image URLs without escaping the repo root', () => {
    const md = `
![A](docs/../img/a.png)
![B](../../b.png)
<img src="./x/./y/../c.png" />
`;
    const out = rewriteRelativeReadmeUrls(md, 'Foo', 'Bar', 'main');
    expect(out).toContain('![A](https://raw.githubusercontent.com/Foo/Bar/main/img/a.png)');
    expect(out).toContain('![B](https://raw.githubusercontent.com/Foo/Bar/main/b.png)');
    expect(out).toContain('<img src="https://raw.githubusercontent.com/Foo/Bar/main/x/c.png"');
  });
});

describe('renderSanitizedReadme relative links', () => {
  const blob = 'https://github.com/Foo/Bar/blob/main';
  const render = (md: string) => renderSanitizedReadme(md, 'Foo', 'Bar', 'main');

  it('points relative Markdown links at the file in the repo on GitHub', () => {
    const html = render('[Docs](docs/Usage.md) [License](./LICENSE) [Header](/Source/Foo.h)');
    expect(html).toContain(`href="${blob}/docs/Usage.md"`);
    expect(html).toContain(`href="${blob}/LICENSE"`);
    expect(html).toContain(`href="${blob}/Source/Foo.h"`);
  });

  it('points relative HTML anchors at the file in the repo on GitHub', () => {
    const html = render('<a href="docs/Usage.md">Docs</a>');
    expect(html).toContain(`href="${blob}/docs/Usage.md"`);
  });

  it('rewrites reference-style Markdown links', () => {
    const html = render('See [the guide][guide].\n\n[guide]: docs/a.md');
    expect(html).toContain(`href="${blob}/docs/a.md"`);
  });

  it('keeps fragments and queries on rewritten links', () => {
    const html = render('[A](docs/a.md#install) [B](docs/b.md?plain=1#L10)');
    expect(html).toContain(`href="${blob}/docs/a.md#install"`);
    expect(html).toContain(`href="${blob}/docs/b.md?plain=1#L10"`);
  });

  it('resolves ./ and ../ segments without escaping the repo root', () => {
    const html = render('[A](./docs/../src/x.cpp) [B](../../outside.md) <a href="../y.md">Y</a>');
    expect(html).toContain(`href="${blob}/src/x.cpp"`);
    expect(html).toContain(`href="${blob}/outside.md"`);
    expect(html).toContain(`href="${blob}/y.md"`);
  });

  it('leaves in-page anchors, absolute and protocol-relative URLs unchanged', () => {
    const html = render(
      '[Top](#usage) [Site](https://example.com/a) [Mail](mailto:a@b.c) [Proto](//cdn.example.com/x) <a href="#faq">FAQ</a>',
    );
    expect(html).toContain('href="#usage"');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('href="mailto:a@b.c"');
    expect(html).toContain('href="//cdn.example.com/x"');
    expect(html).toContain('href="#faq"');
    expect(html).not.toContain(`${blob}/#`);
  });

  it('still strips disallowed schemes from links', () => {
    const html = render('[x](javascript:alert(1)) <a href="data:text/html,hi">d</a>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:');
    expect(html).not.toContain('github.com/Foo/Bar/blob');
  });
});

describe('renderSanitizedReadme', () => {
  it('strips script tags and inline event handlers while keeping safe markup', () => {
    const md = `
# Title
<script>alert('xss')</script>
<img src="docs/shot.png" onerror="alert(1)" />

[Link](javascript:alert(1))
<a href="javascript:alert(2)">XSS</a>
`;
    const html = renderSanitizedReadme(md, 'Foo', 'Bar', 'main');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('src="https://raw.githubusercontent.com/Foo/Bar/main/docs/shot.png"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
  });
});

describe('extractFirstReadmeImage', () => {
  it('skips shield/starline badges and resolves the first real relative image', () => {
    const md = `
[![Build](https://img.shields.io/badge/build-passing-green)](https://example.com)
![Stars](https://raw.githubusercontent.com/Foo/Bar/refs/heads/starlines/Foo/Bar/starline.svg)
![Preview](./docs/preview.png)
`;
    expect(extractFirstReadmeImage(md, 'Foo', 'Bar', 'main')).toBe(
      'https://raw.githubusercontent.com/Foo/Bar/main/docs/preview.png',
    );
  });

  it('rewrites GitHub /blob/ image URLs to raw.githubusercontent.com', () => {
    const md = '![](https://github.com/ncsoft/Unreal.js/blob/master/doc/images/UnrealJs_JavascriptConsole.gif)';
    expect(extractFirstReadmeImage(md, 'ncsoft', 'Unreal.js', 'master')).toBe(
      'https://raw.githubusercontent.com/ncsoft/Unreal.js/master/doc/images/UnrealJs_JavascriptConsole.gif',
    );
  });

  it('picks the earliest non-badge image across HTML and Markdown and skips /badges/ SVGs', () => {
    const md = `
![](https://glama.ai/mcp/servers/miracle1814/ue5-automation/badges/score.svg)
<img src="docs/hero.png" alt="Hero" />
![Later](./docs/later.png)
`;
    expect(extractFirstReadmeImage(md, 'Foo', 'Bar', 'main')).toBe(
      'https://raw.githubusercontent.com/Foo/Bar/main/docs/hero.png',
    );
  });
});
