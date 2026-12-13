import { describe, expect, it } from 'vitest';

import { MAX_NESTING_DEPTH, RESOLVE_ALLOWANCE, sanitizeHtml } from '../../src/parse/sanitize.ts';

describe('sanitizeHtml', () => {
  it('keeps ordinary prose markup and its useful attributes', () => {
    const html =
      '<p>Hi <em>there</em> <strong>you</strong></p><figure><img src="https://x.example/a.png" alt="A" title="T" width="10" height="20"><figcaption>Cap</figcaption></figure>' +
      '<ul><li>one</li></ul><blockquote>q</blockquote><pre><code>x</code></pre><h2>h</h2><table><tr><td>c</td></tr></table><hr><sup>1</sup>' +
      '<video src="https://x.example/v.mp4"></video><audio src="https://x.example/a.mp3"></audio>';
    const clean = sanitizeHtml(html);
    for (const kept of [
      '<em>there</em>',
      '<figcaption>Cap</figcaption>',
      '<li>one</li>',
      '<code>x</code>',
      '<td>c</td>',
      '<sup>1</sup>',
    ]) {
      expect(clean).toContain(kept);
    }
    expect(clean).toContain(
      '<img src="https://x.example/a.png" alt="A" title="T" width="10" height="20" />',
    );
    expect(clean).toContain('<video src="https://x.example/v.mp4"></video>');
    expect(clean).toContain('<audio src="https://x.example/a.mp3"></audio>');
  });

  it('drops elements that can run or embed code', () => {
    const html =
      '<p>ok</p><script>alert(1)</script><style>p{}</style><iframe src="https://evil.example"></iframe>' +
      '<object data="x"></object><embed src="x"><form action="/x"><input name="q"></form>';
    expect(sanitizeHtml(html)).toBe('<p>ok</p>');
  });

  it('drops event handlers and script URLs', () => {
    const html =
      '<p onclick="x()" onmouseover="y()">p</p><a href="javascript:alert(1)">a</a><a href="JaVaScRiPt:alert(1)">b</a>' +
      '<a href="java&#x09;script:alert(1)">c</a><a href="vbscript:msgbox(1)">d</a><img src="javascript:alert(1)">';
    expect(sanitizeHtml(html)).toBe('<p>p</p><a>a</a><a>b</a><a>c</a><a>d</a><img />');
  });

  it('keeps data: images in img src and drops every other data: URL', () => {
    const html =
      '<img src="data:image/png;base64,AAAA"><img src="data:text/html,<script>x</script>">' +
      '<a href="data:text/html,x">l</a><a href="data:image/png;base64,AAAA">i</a>';
    expect(sanitizeHtml(html)).toBe(
      '<img src="data:image/png;base64,AAAA" /><img /><a>l</a><a>i</a>',
    );
  });

  it('resolves relative href and src against the base URL', () => {
    const html =
      '<a href="/about">a</a><img src="pic.png"><a href="#top">t</a><a href="https://other.example/x">o</a>';
    expect(sanitizeHtml(html, 'https://blog.example/posts/1.html')).toBe(
      '<a href="https://blog.example/about">a</a><img src="https://blog.example/posts/pic.png" />' +
        '<a href="https://blog.example/posts/1.html#top">t</a><a href="https://other.example/x">o</a>',
    );
  });

  it('stops resolving once resolving has added the markup’s length and the allowance', () => {
    const base = `https://blog.example/${'p'.repeat(8_000)}/`;
    const html = '<img src=x>'.repeat(1_000);
    const added = base.length;
    const resolvedCount = Math.floor((html.length + RESOLVE_ALLOWANCE) / added);
    const resolved = `<img src="${base}x" />`;
    expect(sanitizeHtml(html, base)).toBe(
      resolved.repeat(resolvedCount) + '<img />'.repeat(1_000 - resolvedCount),
    );
  });

  it('resolves within the allowance after markup nested too deep is cut', () => {
    const base = `https://blog.example/${'p'.repeat(8_000)}/`;
    const html = `${'<img src=x>'.repeat(20)}<iframe>${'<div>'.repeat(MAX_NESTING_DEPTH + 10)}`;
    expect(sanitizeHtml(html, base).startsWith(`<img src="${base}x" />`)).toBe(true);
  });

  it('spends none of the allowance on URLs the allow-list throws away', () => {
    const base = `https://blog.example/${'p'.repeat(8_000)}/`;
    const thrownAway = '<script src=x></script><iframe src=x></iframe><p href=x>t</p>';
    const html = thrownAway.repeat(30) + '<img src=y>'.repeat(5);
    expect(sanitizeHtml(html, base)).toBe(
      '<p>t</p>'.repeat(30) + `<img src="${base}y" />`.repeat(5),
    );
  });

  it('drops a tag named after an object property, with its URL', () => {
    const html = '<constructor href=x>a</constructor><constructor src=x>b</constructor>';
    expect(sanitizeHtml(html, 'https://b.example/')).toBe('ab');
  });

  it('leaves relative URLs alone without a base URL', () => {
    expect(sanitizeHtml('<a href="/about">a</a>')).toBe('<a href="/about">a</a>');
  });
});
