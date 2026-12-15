import { describe, expect, it } from 'vitest';
import { dba, dtw, meanLength } from './dtw';

describe('dtw', () => {
  it('a stretched copy is at distance 0, with the stretch in the path', () => {
    expect(dtw([1, 2, 3], [1, 2, 2, 3])).toEqual({
      distance: 0,
      normalized: 0,
      path: [
        [0, 0],
        [1, 1],
        [1, 2],
        [2, 3],
      ],
    });
  });

  it('sums absolute differences along the cheapest path and divides by its length', () => {
    // 10↔10 (0), 20↔10 or 20↔30 (10), 30↔30 (0).
    const a = dtw([10, 20, 30], [10, 30])!;
    expect(a.distance).toBe(10);
    expect(a.path).toEqual([
      [0, 0],
      [1, 0],
      [2, 1],
    ]);
    expect(a.normalized).toBeCloseTo(10 / 3);
  });

  it('two flat curves are as far apart as their levels, whatever their lengths', () => {
    expect(dtw([0, 0], [10, 10, 10])).toMatchObject({ distance: 30, normalized: 10 });
    expect(dtw([0, 0, 0, 0, 0], [10, 10])!.normalized).toBe(10);
  });

  it('is the same both ways round, also normalised', () => {
    const [x, y] = [
      [0, 50, 50, 100, 20],
      [10, 10, 90],
    ];
    expect(dtw(x, y)!.distance).toBe(dtw(y, x)!.distance);
    expect(dtw(x, y)!.normalized).toBe(dtw(y, x)!.normalized);
  });

  it('a single value is matched to every value of the other series', () => {
    expect(dtw([50], [40, 70])).toEqual({
      distance: 30,
      normalized: 15,
      path: [
        [0, 0],
        [0, 1],
      ],
    });
    expect(dtw([40, 70], [50])!.path).toEqual([
      [0, 0],
      [1, 0],
    ]);
    expect(dtw([3], [3])).toEqual({ distance: 0, normalized: 0, path: [[0, 0]] });
  });

  it('has nothing to say about an empty series', () => {
    expect(dtw([], [1])).toBeNull();
    expect(dtw([1], [])).toBeNull();
    expect(dtw([], [])).toBeNull();
  });
});

describe('dba', () => {
  it('of nothing is null, of one series is that series', () => {
    expect(dba([])).toBeNull();
    expect(dba([[], []])).toBeNull();
    expect(dba([[10, 80, 80, 30]])).toEqual([10, 80, 80, 30]);
    expect(dba([[42]])).toEqual([42]);
  });

  it('of single values is their mean', () => {
    expect(dba([[20], [40]])).toEqual([30]);
    expect(dba([[0], [30], [60], []])).toEqual([30]);
  });

  it('averages matched values point by point', () => {
    // Starting at [0, 10] (tie: the first), the diagonal matches 0↔10 and 10↔20.
    expect(
      dba([
        [0, 10],
        [10, 20],
      ]),
    ).toEqual([5, 15]);
  });

  it('keeps a shared step that happens at different times, instead of smearing it', () => {
    // A point-wise mean would be [0, 5, 10].
    expect(
      dba([
        [0, 0, 10],
        [0, 10, 10],
      ]),
    ).toEqual([0, 0, 10]);
  });

  it('runs as long as at least two series do', () => {
    expect(
      dba([
        [50, 50],
        [50, 50, 50],
        [50, 50, 50],
      ]),
    ).toEqual([50, 50, 50]);
    expect(
      dba([
        [0, 100, 0, 100],
        [20, 30, 40],
        [20, 30, 41],
      ]),
    ).toHaveLength(3);
    // Mostly short chats: the curve still reaches the second longest, not the typical short one.
    const curve = dba([[40, 40], [40, 40], [40, 40], [40, 40, 40, 40, 40], [40, 40, 40, 40, 40, 40, 40, 40]])!;
    expect(curve).toHaveLength(5);
    expect(curve.every((v) => Math.abs(v - 40) < 1e-9)).toBe(true);
  });

  it('meanLength: the second longest length, or the only one', () => {
    expect(meanLength([])).toBe(0);
    expect(meanLength([[1, 2, 3]])).toBe(3);
    expect(meanLength([[1], [1, 2, 3, 4], [1, 2]])).toBe(2);
    expect(meanLength([[1, 2, 3], [1], [1, 2, 3]])).toBe(3);
  });
});
