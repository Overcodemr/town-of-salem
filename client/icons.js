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

  // A hooded, cloaked silhouette — the generic townsperson, used for the
  // Villager role and as the default player-list avatar.
  var FIGURE = svg(
    '<circle cx="12" cy="7.2" r="3.3" fill="currentColor"/>' +
    '<path d="M5 20.5c0-4.2 3.1-7 7-7s7 2.8 7 7" fill="currentColor"/>'
  );

  var ICONS = {
    SHERIFF: svg(
      '<path d="M12 2.5l2.1 2.6 3.3-.6.2 3.3 3 1.5-1.8 2.8 1.8 2.8-3 1.5-.2 3.3-3.3-.6L12 21.5l-2.1-2.6-3.3.6-.2-3.3-3-1.5 1.8-2.8-1.8-2.8 3-1.5.2-3.3 3.3.6z" fill="currentColor"/>' +
      '<circle cx="12" cy="12" r="3" fill="var(--bg-0)"/>'
    ),
    DOCTOR: svg(
      '<circle cx="12" cy="12" r="9.3" fill="currentColor" opacity="0.16"/>' +
      '<circle cx="12" cy="12" r="9.3" stroke="currentColor" stroke-width="1.4"/>' +
      '<path d="M12 7v10M7 12h10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'
    ),
    BODYGUARD: svg(
      '<path d="M12 2.3l7.5 2.7v6c0 5-3.2 8.7-7.5 10.7-4.3-2-7.5-5.7-7.5-10.7v-6z" fill="currentColor" opacity="0.18"/>' +
      '<path d="M12 2.3l7.5 2.7v6c0 5-3.2 8.7-7.5 10.7-4.3-2-7.5-5.7-7.5-10.7v-6z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<path d="M12 3.5v17" stroke="currentColor" stroke-width="1.2" opacity="0.6"/>'
    ),
    GODFATHER: svg(
      '<path d="M3.5 15.8c0-1.4 3.8-2.3 8.5-2.3s8.5.9 8.5 2.3-3.8 1.9-8.5 1.9-8.5-.5-8.5-1.9z" fill="currentColor"/>' +
      '<path d="M6 15.3V9.8c0-3.3 2.7-6 6-6s6 2.7 6 6v5.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path d="M6 15.3c0-2 2.7-3.4 6-3.4s6 1.4 6 3.4" fill="currentColor"/>'
    ),
    MAFIOSO: svg(
      '<path d="M4 19.5L15 8.4l1.6 1.6L5.6 21z" fill="currentColor"/>' +
      '<path d="M15 8.4l2.3-2.3a1.6 1.6 0 012.3 0l.3.3a1.6 1.6 0 010 2.3L17.6 11z" fill="currentColor" opacity="0.85"/>' +
      '<path d="M4 19.5l-.9 2.3a.5.5 0 00.6.6l2.3-.9z" fill="currentColor" opacity="0.6"/>'
    ),
    JESTER: svg(
      '<path d="M4 19c1-5.5 3.4-9.5 4.6-11.4.5-.8 1.7-.7 2 .2.9 2.6 2.6 4 5.3 4.3.9.1 1.2 1.3.5 1.9-1.7 1.4-2.6 3.2-1.7 5.7z" fill="currentColor" opacity="0.9"/>' +
      '<circle cx="6.3" cy="19.4" r="1.3" fill="currentColor"/>' +
      '<circle cx="16.3" cy="9.6" r="1.3" fill="currentColor"/>' +
      '<circle cx="12.6" cy="19.6" r="1.1" fill="currentColor"/>'
    ),
    SERIAL_KILLER: svg(
      '<path d="M4 20L15.5 8.5l1.7 1.7L6.7 21.7z" fill="currentColor"/>' +
      '<path d="M15.5 8.5l2-2a2 2 0 012.8 0l.7.7a2 2 0 010 2.8l-2 2z" fill="currentColor" opacity="0.85"/>' +
      '<path d="M5.6 19.3c-.6.9-.9 2-.9 2s1.1-.3 2-.9z" fill="var(--red)"/>'
    ),
    VILLAGER: FIGURE,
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
