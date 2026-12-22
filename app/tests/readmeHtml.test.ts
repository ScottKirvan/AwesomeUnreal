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
