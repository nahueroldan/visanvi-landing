import { describe, expect, it } from 'vitest';
import { KIND_RULES, MAX_VIDEO_BYTES, parseMediaPathname, parseRequestPathname, parseUploadPayload } from '../src/lib/media-rules';
import { sniffMedia } from '../src/lib/media-sniff';
import { exeBytes, jpegBytes, mp4Bytes, pngBytes, webmBytes, webpBytes } from './helpers/media';

describe('rutas del store', () => {
  it('acepta media/<clase>/<nombre>.<ext> coherentes', () => {
    expect(parseMediaPathname('media/img/ab12cd34.webp')).toEqual({ kind: 'img', ext: 'webp', mime: 'image/webp' });
    expect(parseMediaPathname('media/thumb/ab12-CD_9.jpg')).toEqual({ kind: 'thumb', ext: 'jpg', mime: 'image/jpeg' });
    expect(parseMediaPathname('media/video/x1.mp4')?.mime).toBe('video/mp4');
    expect(parseMediaPathname('media/video/x1.webm')?.mime).toBe('video/webm');
    expect(parseMediaPathname('media/poster/x1.webp')?.kind).toBe('poster');
  });

  it('rechaza traversal, prefijos, extensiones y clases incoherentes', () => {
    for (const bad of [
      '../media/img/a.webp', 'media/../img/a.webp', 'media/img/../a.webp', 'media/img/a/../b.webp', '/media/img/a.webp', 'media/img//a.webp',
      'media/img/a.webp/', 'media/img/.webp', 'media/img/a.exe', 'media/img/a.php.webp', 'media/img/a b.webp', 'media/img/a%2fb.webp', 'media/img/a%2e%2e.webp',
      'media/other/a.webp', 'other/img/a.webp', 'media/img/a.png', 'media/img/a.mp4', 'media/video/a.jpg', 'media/video/a.webp', 'media/thumb/a.webm',
      'media/img/a\\b.webp', 'media/img/a\0.webp', 'media/img/ñ.webp', 'MEDIA/img/a.webp', 'media/img/-a.webp', '', 'media',
    ]) {
      expect([bad, parseMediaPathname(bad)]).toEqual([bad, null]);
    }
    expect(parseMediaPathname(undefined)).toBeNull();
    expect(parseMediaPathname(42)).toBeNull();
  });

  it('el nombre que pide el navegador es más corto que el final (con sufijo aleatorio)', () => {
    expect(parseRequestPathname(`media/img/${'a'.repeat(80)}.webp`)).not.toBeNull();
    expect(parseRequestPathname(`media/img/${'a'.repeat(81)}.webp`)).toBeNull();
    expect(parseMediaPathname(`media/img/${'a'.repeat(100)}.webp`)).not.toBeNull();
    expect(parseMediaPathname(`media/img/${'a'.repeat(121)}.webp`)).toBeNull();
  });

  it('reglas por clase: el video tiene el tope de 30 MB', () => {
    expect(KIND_RULES.video.maxBytes).toBe(MAX_VIDEO_BYTES);
    expect(KIND_RULES.video.maxBytes).toBe(30 * 1024 * 1024);
    expect(KIND_RULES.thumb.maxBytes).toBeLessThan(KIND_RULES.img.maxBytes);
  });
});

describe('payload del pedido de token', () => {
  it('lee tipo y tamaño; rechaza lo mal formado', () => {
    expect(parseUploadPayload('{"contentType":"image/webp","size":1234.7}')).toEqual({ contentType: 'image/webp', size: 1234 });
    for (const bad of [null, '', 'no-json', '{}', '{"contentType":1,"size":1}', '{"contentType":"a","size":"1"}', '{"contentType":"a","size":0}', '{"contentType":"a","size":-5}', '{"contentType":"a","size":1e999}', 'x'.repeat(301)]) {
      expect([bad, parseUploadPayload(bad)]).toEqual([bad, null]);
    }
  });
});

describe('magic bytes', () => {
  it('reconoce JPEG, PNG, WebP (con sus dimensiones), MP4 y WebM', () => {
    expect(sniffMedia(jpegBytes())).toEqual({ mime: 'image/jpeg' });
    expect(sniffMedia(pngBytes())).toEqual({ mime: 'image/png' });
    expect(sniffMedia(mp4Bytes())).toEqual({ mime: 'video/mp4' });
    expect(sniffMedia(webmBytes())).toEqual({ mime: 'video/webm' });
    expect(sniffMedia(webpBytes(1600, 1000, 'VP8 '))).toEqual({ mime: 'image/webp', width: 1600, height: 1000 });
    expect(sniffMedia(webpBytes(1234, 567, 'VP8L'))).toEqual({ mime: 'image/webp', width: 1234, height: 567 });
    expect(sniffMedia(webpBytes(4000, 3000, 'VP8X'))).toEqual({ mime: 'image/webp', width: 4000, height: 3000 });
  });

  it('acepta solo las marcas ftyp de un mp4 de video normal', () => {
    for (const brand of ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash']) expect([brand, sniffMedia(mp4Bytes(brand))]).toEqual([brand, { mime: 'video/mp4' }]);
  });

  it('rechaza falsificaciones: un .exe, texto, vacío, un RIFF que no es WebP, HEIC y Matroska', () => {
    expect(sniffMedia(exeBytes())).toBeNull();
    expect(sniffMedia(new TextEncoder().encode('<?php echo 1; ?>'))).toBeNull();
    expect(sniffMedia(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffMedia(new Uint8Array())).toBeNull();
    expect(sniffMedia(new Uint8Array([0xff, 0xd8]))).toBeNull();
    const wav = webpBytes(); wav.set(new TextEncoder().encode('WAVE'), 8);
    expect(sniffMedia(wav)).toBeNull();
    expect(sniffMedia(mp4Bytes('heic'))).toBeNull();
    for (const brand of ['M4A ', 'M4B ', '3gp4', 'crx ', 'f4v ', 'mif1', 'XXXX']) expect([brand, sniffMedia(mp4Bytes(brand))]).toEqual([brand, null]);
    expect(sniffMedia(mp4Bytes('avif'))).toBeNull();
    expect(sniffMedia(mp4Bytes('qt  '))).toBeNull();
    expect(sniffMedia(webmBytes('matroska'))).toBeNull();
  });
});
