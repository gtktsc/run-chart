import { ERROR_CODES } from '@constants';
import { doctorReport } from '@cli/doctor';
import type { SamplingBackend } from '@services/sampling/types';

describe('doctor backend checks', () => {
  const backend = (): SamplingBackend => ({
    name: 'darwin-ps',
    preflight: jest.fn(async () => {}),
    snapshot: jest.fn(),
    dispose: jest.fn(async () => {}),
  });
  it('checks capabilities without a workload or snapshot and disposes helpers', async () => {
    const os = backend();
    const report = await doctorReport(() => os);
    expect(report).toContain('darwin-ps');
    expect(report).toContain('ready');
    expect(os.preflight).toHaveBeenCalledTimes(1);
    expect(os.snapshot).not.toHaveBeenCalled();
    expect(os.dispose).toHaveBeenCalledTimes(1);
  });
  it('disposes helpers when preflight fails and preserves actionable errors', async () => {
    const os = backend();
    os.preflight = async () => {
      throw new Error('backend unavailable');
    };
    await expect(doctorReport(() => os)).rejects.toThrow('backend unavailable');
    expect(os.dispose).toHaveBeenCalledTimes(1);
  });

  it.each(['21.9.0', '22.0.0', '22.17.9'])(
    'rejects unsupported Node %s before selecting a backend',
    async (version) => {
      const original = Object.getOwnPropertyDescriptor(process.versions, 'node')!;
      Object.defineProperty(process.versions, 'node', { configurable: true, value: version });
      const factory = jest.fn(backend);
      try {
        await expect(doctorReport(factory)).rejects.toMatchObject({
          code: ERROR_CODES.PREFLIGHT,
          message: 'Node.js 22.18.0 or later is required.',
        });
        expect(factory).not.toHaveBeenCalled();
      } finally {
        Object.defineProperty(process.versions, 'node', original);
      }
    },
  );

  it.each(['22.18.0', '22.18.1', '23.0.0', '24.0.0'])(
    'accepts supported Node %s',
    async (version) => {
      const original = Object.getOwnPropertyDescriptor(process.versions, 'node')!;
      Object.defineProperty(process.versions, 'node', { configurable: true, value: version });
      const os = backend();
      try {
        await expect(doctorReport(() => os)).resolves.toContain(`Runtime: Node ${version}`);
        expect(os.preflight).toHaveBeenCalledTimes(1);
        expect(os.dispose).toHaveBeenCalledTimes(1);
      } finally {
        Object.defineProperty(process.versions, 'node', original);
      }
    },
  );
});
