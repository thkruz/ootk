import { OotkError, ValidationError } from '../index';

function makeError(): OotkError {
  return new OotkError('boom');
}

function makeValidation(): ValidationError {
  return new ValidationError('bad', 'f', 1);
}

describe('OotkError stack trace', () => {
  it('starts the stack at the creating function, not the constructor', () => {
    const stack = makeError().stack ?? '';
    const frames = stack.split('\n').slice(1);

    expect(frames[0]).toContain('makeError');
    expect(stack).not.toContain('new OotkError');
  });

  it('omits subclass constructor frames from the stack', () => {
    const stack = makeValidation().stack ?? '';

    expect(stack.split('\n')[1]).toContain('makeValidation');
    expect(stack).not.toContain('new ValidationError');
    expect(stack).not.toContain('new OotkError');
  });
});
