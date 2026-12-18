import { EpochGPS } from '../../main';

describe('EpochGPS', () => {
  it('should be constructed from a week and seconds', () => {
    const week = 1;
    const seconds = 5;
    const epoch = new EpochGPS(week, seconds);

    expect(epoch.week).toEqual(week);
    expect(epoch.seconds).toEqual(seconds);
    expect(epoch.week10Bit).toMatchSnapshot();
    expect(epoch.week13Bit).toMatchSnapshot();
  });

  // toString
  it('should convert to a string', () => {
    const week = 1;
    const seconds = 5;
    const epoch = new EpochGPS(week, seconds);

    expect(epoch.toString()).toMatchSnapshot();
  });

  // toUTC
  it('should convert to a UTC epoch', () => {
    const week = 1;
    const seconds = 5;
    const epoch = new EpochGPS(week, seconds);

    expect(epoch.toUTC()).toMatchSnapshot();
  });

  it('accepts GPS week zero and fractional seconds up to the next week', () => {
    expect(new EpochGPS(0, 0).toUTC().toDateTime().toISOString()).toBe('1980-01-06T00:00:00.000Z');
    expect(new EpochGPS(0, 604799.75).toUTC().toDateTime().toISOString()).toBe('1980-01-12T23:59:59.750Z');
  });

  it.each([-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid week %s', (week) => {
    expect(() => new EpochGPS(week, 0)).toThrow(expect.objectContaining({
      name: 'ValidationError',
      message: 'GPS week must be a non-negative safe integer',
      field: 'week',
      value: week,
    }));
  });

  it.each([-0.01, 604800, 604801, NaN, Infinity, -Infinity])('rejects invalid seconds %s', (seconds) => {
    expect(() => new EpochGPS(0, seconds)).toThrow(expect.objectContaining({
      name: 'ValidationError',
      message: 'GPS seconds must be in [0, 604800)',
      field: 'seconds',
      value: seconds,
    }));
  });

  // week10Bit rollover
  it('should correctly calculate week10Bit for values exceeding 1024', () => {
    const epoch = new EpochGPS(1024, 0);

    expect(epoch.week10Bit).toEqual(0);
  });

  it('should correctly calculate week10Bit for values below rollover', () => {
    const epoch = new EpochGPS(500, 0);

    expect(epoch.week10Bit).toEqual(500);
  });

  // week13Bit rollover
  it('should correctly calculate week13Bit for values exceeding 8192', () => {
    const epoch = new EpochGPS(8192, 0);

    expect(epoch.week13Bit).toEqual(0);
  });

  it('should correctly calculate week13Bit for values below rollover', () => {
    const epoch = new EpochGPS(5000, 0);

    expect(epoch.week13Bit).toEqual(5000);
  });

  // getReference
  it('should return the GPS reference epoch via getReference()', () => {
    const reference = EpochGPS.getReference();

    expect(reference.toDateTime().toISOString()).toEqual('1980-01-06T00:00:00.000Z');
  });
});
