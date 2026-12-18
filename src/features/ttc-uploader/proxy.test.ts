import { describe, expect, it } from 'vitest';
import { createStoryProxy, proxyHost } from './proxy';

describe('createStoryProxy', () => {
  it('is off while the switch is off, whatever the address', () => {
    expect(createStoryProxy({ enabled: false, url: 'http://u:p@h:1' })).toEqual({ kind: 'off' });
    expect(createStoryProxy({ enabled: false, url: 'not an address' })).toEqual({ kind: 'off' });
  });

  it('is on with the trimmed address and shows only its host', () => {
    expect(createStoryProxy({ enabled: true, url: ' http://u:p@proxy.example:823 \n' })).toEqual({
      kind: 'on',
      url: 'http://u:p@proxy.example:823',
      host: 'proxy.example',
    });
    expect(createStoryProxy({ enabled: true, url: 'https://proxy.example' })).toMatchObject({ kind: 'on', host: 'proxy.example' });
    expect(createStoryProxy({ enabled: true, url: 'http://u:p@proxy.example:823/' })).toMatchObject({ kind: 'on', host: 'proxy.example' });
  });

  it.each([
    '',
    '   ',
    'proxy.example:823',
    'socks5://h:1',
    'ftp://h',
    'http://',
    // A password typed raw with "/" after digits: the user would become the host, shown in the modal.
    'http://user:12345/abc@proxy.example:823',
    'http://proxy.example:823/path',
    'http://proxy.example:823?x=1',
    'http://proxy.example:823#f',
  ])('is unusable when on with %j', (url) => {
    expect(createStoryProxy({ enabled: true, url })).toEqual({ kind: 'bad' });
  });
});

describe('proxyHost', () => {
  it('reads the host of an http(s) address only', () => {
    expect(proxyHost('http://u:p%40ss@127.0.0.1:8080')).toBe('127.0.0.1');
    expect(proxyHost('h:1')).toBeNull();
  });
});
