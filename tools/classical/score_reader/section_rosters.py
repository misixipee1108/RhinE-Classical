"""Edition-specific row labels, in printed order. No pitches or recording times."""
STRINGS = ('violin_1', 'violin_2', 'viola', 'cello', 'bass')

# Tchaikovsky VI, Jurgenson (IMSLP 105425). Physical rows differ from the
# 21 MusicXML parts of the separate MCTL edition. A shared bass trombone /
# tuba line cannot reliably identify either instrument in isolation.
_WINDS = ('flute', 'flute', 'flute', 'oboe', 'clarinet', 'clarinet', 'bassoon',
          'horn', 'horn', 'trumpet', 'trombone', '', 'timpani')
_LOW = ('viola', 'viola', 'cello', 'cello', 'bass', 'bass')
_PERCUSSION = _WINDS + ('percussion',)
_JURGENSON = 'da402f998c17d6dcab80c873013e15e7a43ae41463cdd52b4b1d95ce51578045'

# An initial page for each recurring layout. Key by PDF fingerprint and physical
# page, never by title, recording, or just the number of parts in a movement.
PAGE_ROWS = {
    _JURGENSON: {
        3: _WINDS + STRINGS[:2] + ('viola', 'viola', 'cello', 'bass', 'bass'),
        10: _WINDS + STRINGS,
        79: _WINDS + STRINGS,
        118: _PERCUSSION + tuple(s for s in STRINGS for _ in range(2)),
        131: _PERCUSSION + STRINGS,
        199: _PERCUSSION + STRINGS,
    },
}

# On these changes of system the recognizer repacks the remaining rows. Each
# entry gives the expected staff counts and the corresponding *page-local*
# output row numbers per system. Only apply to a matching recognition layout.
SYSTEM_ROWS = {
    _JURGENSON: {
        218: (
            ((1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11),
             ('clarinet', 'clarinet', 'bassoon', 'horn', 'horn', 'timpani') + STRINGS),
            ((1, 2, 3, 4, 5, 6, 7), ('horn', 'horn', 'trombone', '', 'timpani', 'percussion', 'bass')),
        ),
        221: (
            ((1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11),
             ('clarinet', 'clarinet', 'bassoon', 'horn', 'horn') + _LOW),
            ((3, 8, 9, 10, 11), ('bassoon',) + _LOW[2:]),
            ((1, 2, 3, 4), _LOW[2:]),
        ),
    },
}
