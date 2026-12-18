import { describe, expect, it } from 'vitest';
import { TransformCache } from '../TransformCache';

describe('TransformCache', () => {
  it('stays bounded even when the oldest key is the empty string', () => {
    TransformCache.add('', 0);
    for (let i = 1; i <= 1500; i++) {
      TransformCache.add(`k${i}`, i);
    }
    expect((TransformCache as unknown as { cache_: Map<string, unknown> }).cache_.size).toBeLessThanOrEqual(1000);
    expect(TransformCache.get('')).toBeUndefined();
    expect(TransformCache.get('k1500')).toBe(1500);
  });
});
