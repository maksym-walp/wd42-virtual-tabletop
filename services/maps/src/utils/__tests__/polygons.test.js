const { readPolygons } = require('../polygons');

describe('readPolygons', () => {
  it('accepts several rings and rounds coordinates', () => {
    const out = readPolygons([[[0.1234567, 0], [1, 0], [0.5, 1]], [[0, 0], [0.2, 0], [0.1, 0.1]]]);
    expect(out.value[0][0]).toEqual([0.123457, 0]);
    expect(out.value).toHaveLength(2);
  });

  it.each([
    ['not an array', 'x'],
    ['short ring', [[[0, 0], [1, 1]]]],
    ['bad point', [[[0, 0], [1, 1], [0.5]]]],
    ['out of range', [[[0, 0], [1, 1], [-0.1, 0]]]],
  ])('rejects %s', (_n, raw) => {
    expect(readPolygons(raw).error).toBeTruthy();
  });
});
