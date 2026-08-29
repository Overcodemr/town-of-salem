// Hand-drawn inline SVG icon set for the game's visual chrome — role
// emblems, phase sun/moon, skull, flame, quill, and faction icons for the
// winner banner. No external image assets: everything here is a small
// <svg> string using currentColor, so CSS controls size/color the same
// way it would for text. Keeps the zero-dependency, no-build-step
// promise the rest of the client makes.
(function (global) {
  'use strict';

  function svg(inner, viewBox) {
    return '<svg viewBox="' + (viewBox || '0 0 24 24') + '" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + inner + '</svg>';
  }

  // Every role is drawn as a bust portrait — a shared head-and-shoulders
  // silhouette with role-specific headwear, a mask, or an emblem laid on
  // top, so each role reads as a little character rather than a generic
  // glyph. Cutout details (eyes, visor slits, creases) punch through to
  // var(--bg-0) the same way a real badge or mask would show its holes.
  var SHOULDERS = '<path d="M5.5 31c0-9.7 4.3-13.4 10.5-13.4S26.5 21.3 26.5 31z" fill="currentColor"/>';
  var HEAD = '<circle cx="16" cy="12.2" r="6.4" fill="currentColor"/>';

  // Every bust breathes gently as one unit — shoulders, head, and whatever
  // headwear/mask sits on top all move together, so it reads as a living
  // little character rather than a static badge.
  function bust(extraBehind, extraFront) {
    return svg('<g class="bust-idle">' + (extraBehind || '') + SHOULDERS + HEAD + (extraFront || '') + '</g>', '0 0 32 32');
  }

  // Bare-headed townsperson — the plain default look, and the fallback
  // "unknown role" avatar everywhere a role hasn't been revealed yet.
  var FIGURE = bust('', '<path d="M16 17.6v2.6M13.6 18.6L16 20.9l2.4-2.3" stroke="var(--bg-0)" stroke-width="1" fill="none" opacity="0.55"/>');

  var ICONS = {
    VILLAGER: FIGURE,

    // wide-brim hat + a five-point badge pinned to the chest, which glints
    SHERIFF: bust('', (
      '<ellipse cx="16" cy="9.3" rx="9.2" ry="2" fill="currentColor"/>' +
      '<rect x="11.5" y="3.4" width="9" height="6.6" rx="4" fill="currentColor"/>' +
      '<path class="anim-badge" d="M16 21.6l1 2.1 2.3.3-1.7 1.6.4 2.3-2-1.1-2 1.1.4-2.3-1.7-1.6 2.3-.3z" fill="var(--bg-0)"/>'
    )),

    // plague-doctor hood: long beak, round punched-out eyes that blink
    DOCTOR: bust('', (
      '<path d="M16 4.2c-4.6 0-7.4 3.4-7.4 8.2 0 2.5.9 4.5 2.2 5.8 1.6-1.1 3.3-1.8 5.2-1.8s3.6.7 5.2 1.8c1.3-1.3 2.2-3.3 2.2-5.8 0-4.8-2.8-8.2-7.4-8.2z" fill="currentColor"/>' +
      '<path d="M19.4 13.2l6.4 2.1-6.4 1.6z" fill="currentColor"/>' +
      '<g class="anim-doctor-eye">' +
      '<circle cx="13.4" cy="11.8" r="1.1" fill="var(--bg-0)"/>' +
      '<circle cx="18.1" cy="11.4" r="1.1" fill="var(--bg-0)"/>' +
      '</g>'
    )),

    // full domed helm with a cross-shaped visor slit that pulses like a HUD, pauldrons at the shoulders
    BODYGUARD: bust(
      '<circle cx="8.4" cy="20" r="2.1" fill="currentColor"/><circle cx="23.6" cy="20" r="2.1" fill="currentColor"/>',
      (
        '<path d="M16 4.6c-4.9 0-7.9 3.3-7.9 7.9 0 2.2.7 4 1.9 5.3 1.8-1.7 3.8-2.6 6-2.6s4.2.9 6 2.6c1.2-1.3 1.9-3.1 1.9-5.3 0-4.6-3-7.9-7.9-7.9z" fill="currentColor"/>' +
        '<path class="anim-visor" d="M16 8.6v6.4M12.8 11.8h6.4" stroke="var(--bg-0)" stroke-width="1.3"/>'
      )
    ),

    // fedora with a creased crown that tips + a necktie
    GODFATHER: bust('', (
      '<path d="M16 18.4l-1.4 2.8L16 26.2l1.4-5z" fill="var(--bg-0)" opacity="0.85"/>' +
      '<g class="anim-tilt-slow">' +
      '<ellipse cx="16" cy="9" rx="10" ry="1.9" fill="currentColor"/>' +
      '<rect x="11" y="3.6" width="10" height="6" rx="3" fill="currentColor"/>' +
      '<path d="M16 4.2v5.2" stroke="var(--bg-0)" stroke-width="0.9"/>' +
      '</g>'
    )),

    // flat newsboy cap with a small front peak that tips — a rung below the Godfather's fedora
    MAFIOSO: bust('', (
      '<g class="anim-tilt-fast">' +
      '<rect x="10.6" y="6.2" width="10.8" height="4.6" rx="2.3" fill="currentColor"/>' +
      '<ellipse cx="11.2" cy="9.6" rx="3.1" ry="1.3" fill="currentColor"/>' +
      '<circle cx="16" cy="6" r="0.9" fill="currentColor"/>' +
      '</g>'
    )),

    // three-point belled cap that sways, drawn behind the head so the face still reads
    JESTER: bust((
      '<g class="anim-jester-sway">' +
      '<path d="M16 13c-2.6-3.4-5.3-8.6-9.5-9.6 1.7 3.9 1.7 8 3.4 10.8z" fill="currentColor"/>' +
      '<path d="M16 13c.9-5.4.4-9.6 0-11.6-.9 2-1.4 6.2 0 11.6z" fill="currentColor"/>' +
      '<path d="M16 13c2.6-3.4 5.3-8.6 9.5-9.6-1.7 3.9-1.7 8-3.4 10.8z" fill="currentColor"/>' +
      '<circle cx="6.5" cy="3.4" r="1.4" fill="currentColor"/><circle cx="16" cy="1.4" r="1.4" fill="currentColor"/><circle cx="25.5" cy="3.4" r="1.4" fill="currentColor"/>' +
      '</g>'
    ), ''),

    // rough burlap hood: slit eyes that narrow, a stitched jagged mouth that clenches
    SERIAL_KILLER: bust('', (
      '<path d="M16 4.4c-4.4 0-7.2 3.1-7.2 7.5 0 2.5.9 4.6 2.2 5.9 1.7-1.1 3.3-1.7 5-1.7s3.3.6 5 1.7c1.3-1.3 2.2-3.4 2.2-5.9 0-4.4-2.8-7.5-7.2-7.5z" fill="currentColor"/>' +
      '<path class="anim-killer-eyes" d="M12.2 11.2l2 .7M19.8 11.2l-2 .7" stroke="var(--bg-0)" stroke-width="1.1"/>' +
      '<path class="anim-killer-mouth" d="M12.6 15.6l1-.9 1 .9 1-.9 1 .9 1-.9 1 .9 1-.9" stroke="var(--bg-0)" stroke-width="0.85" fill="none"/>'
    )),
  };

  var SUN = svg(
    '<circle cx="12" cy="12" r="4.3" fill="currentColor"/>' +
    '<g stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
    '<path d="M12 2.2v2.6M12 19.2v2.6M21.8 12h-2.6M4.8 12H2.2"/>' +
    '<path d="M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8M18.4 18.4l-1.8-1.8M7.4 7.4L5.6 5.6"/>' +
    '</g>'
  );

  var MOON = svg(
    '<path d="M20 14.2A8.6 8.6 0 019.8 4a8.6 8.6 0 1010.2 10.2z" fill="currentColor"/>' +
    '<circle cx="16.3" cy="6.3" r="0.9" fill="currentColor" opacity="0.7"/>' +
    '<circle cx="19.2" cy="10.6" r="0.6" fill="currentColor" opacity="0.6"/>'
  );

  var SKULL = svg(
    '<path d="M12 3.2c-4.1 0-7.2 3-7.2 6.9 0 2.5 1.3 4.2 2.6 5.3v2.4c0 .6.5 1 1 1h1.1v-2h1v2h2.2v-2h1v2h1.1a1 1 0 001-1v-2.4c1.3-1.1 2.6-2.8 2.6-5.3 0-3.9-3.1-6.9-7.2-6.9z" fill="currentColor"/>' +
    '<circle cx="9.2" cy="10.4" r="1.5" fill="var(--bg-0)"/>' +
    '<circle cx="14.8" cy="10.4" r="1.5" fill="var(--bg-0)"/>' +
    '<path d="M11.1 12.6h1.8l-.9 1.6z" fill="var(--bg-0)"/>'
  );

  var FLAME = svg(
    '<path d="M12 2.5c1 2.4-.4 3.6-1.4 4.8-1.2 1.5-2.3 3-2.3 5.3a3.7 3.7 0 007.4 0c0-1.3-.5-2.2-1.1-3 .1 1.6-.6 2.4-1.4 2.4-1 0-1.5-.8-1.3-1.8.4-1.7 2.4-2.9 2.1-5.3-.1-1-.6-1.8-2-2.4z" fill="currentColor"/>' +
    '<path d="M12 20.7a3.7 3.7 0 003.7-3.7c0-.6-.1-1.1-.3-1.6a3.7 3.7 0 01-6.8 0c-.2.5-.3 1-.3 1.6a3.7 3.7 0 003.7 3.7z" fill="currentColor" opacity="0.001"/>'
  );

  var QUILL = svg(
    '<path d="M19.5 4.5c-4.8.6-9 3-11.8 7.4-1 1.6-1.6 3.2-2 4.6l-1 3.5 3.5-1c1.7-.5 3.6-1.2 5.3-2.4 3.7-2.6 5.5-6.6 6-11.1z" fill="currentColor" opacity="0.9"/>' +
    '<path d="M8.6 15.4L18.5 5.5" stroke="var(--bg-0)" stroke-width="0.9" stroke-linecap="round" opacity="0.5"/>' +
    '<path d="M4.5 19.5l2.3-2.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'
  );

  var CROWN = svg(
    '<path d="M3.5 9l3.4 2.6L12 5l5.1 6.6L20.5 9l-1.4 8.5h-14z" fill="currentColor"/>' +
    '<rect x="5" y="18.3" width="14" height="2.2" rx="0.6" fill="currentColor"/>'
  );

  var MASK = svg(
    '<path d="M3.3 8.5c2.7-1 5.9-1.6 8.7-1.6s6 .6 8.7 1.6c0 6.6-3.7 11-8.7 12.7-5-1.7-8.7-6.1-8.7-12.7z" fill="currentColor" opacity="0.9"/>' +
    '<path d="M7.3 10.6c1 1.4 1 2.9 0 3.9M16.7 10.6c-1 1.4-1 2.9 0 3.9" stroke="var(--bg-0)" stroke-width="1.3" stroke-linecap="round"/>' +
    '<path d="M9.3 17.4c1 .8 3.4.8 4.4 0" stroke="var(--bg-0)" stroke-width="1.2" stroke-linecap="round"/>'
  );

  var DAGGER_KNOT = svg(
    '<path d="M12 2.5L14.5 10 12 21.5 9.5 10z" fill="currentColor"/>' +
    '<circle cx="12" cy="10" r="2.6" fill="var(--bg-0)"/>'
  );

  var LEAF_DIVIDER = svg(
    '<path d="M2 12h6.5M15.5 12H22" stroke="currentColor" stroke-width="1.1"/>' +
    '<path d="M12 12a3 3 0 013-3 3 3 0 01-3 3 3 3 0 01-3-3 3 3 0 013 3z" fill="currentColor"/>',
    '0 0 24 24'
  );

  function roleIcon(roleId) {
    return ICONS[roleId] || ICONS.VILLAGER;
  }

  global.GameIcons = {
    role: roleIcon,
    sun: function () { return SUN; },
    moon: function () { return MOON; },
    skull: function () { return SKULL; },
    flame: function () { return FLAME; },
    quill: function () { return QUILL; },
    crown: function () { return CROWN; },
    mask: function () { return MASK; },
    dagger: function () { return DAGGER_KNOT; },
    divider: function () { return LEAF_DIVIDER; },
  };
})(window);
