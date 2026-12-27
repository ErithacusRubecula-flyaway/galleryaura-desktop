/** Stands in for the frame service, Cognito and S3. */
export interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: any;
}

export function fakeService() {
  const calls: Call[] = [];
  const assets: any[] = [];
  /** Queued status codes for the next matching path. */
  const failures: { match: string; status: number }[] = [];
  const holds: { match: string; gate: Promise<void> }[] = [];
  let next = 0;
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const frame = () => ({ id: 'frame-1', name: 'Testrahmen', orientation: 0, num_assets: assets.length });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ method, url, headers: { ...(init?.headers as Record<string, string>) }, body });
    const hold = holds.findIndex((h) => url.pathname.includes(h.match));
    if (hold >= 0) await holds.splice(hold, 1)[0]!.gate;
    const fail = failures.findIndex((f) => url.pathname.includes(f.match));
    if (fail >= 0) return reply({ message: 'Fehler vom Testdienst' }, failures.splice(fail, 1)[0]!.status);

    if (url.host.startsWith('cognito-identity')) {
      return reply(
        body.IdentityPoolId
          ? { IdentityId: 'id-1' }
          : { Credentials: { AccessKeyId: 'AK', SecretKey: 'SK', SessionToken: 'ST', Expiration: Date.now() / 1000 + 3600 } }
      );
    }
    if (url.host === 's3.amazonaws.com') return new Response('', { status: 200 });
    const route = url.pathname;
    if (route === '/v5/login.json') {
      return reply({ result: { current_user: { id: 'u1', auth_token: 'geheimes-token', email: body.user.email, name: 'Alex' } } });
    }
    if (route === '/v5/frames.json') return reply({ frames: [frame()] });
    if (route === '/v5/frames/frame-1.json') return reply({ frame: frame() });
    if (route.endsWith('/assets.json')) return reply({ assets });
    if (route === '/v5/assets/batch_update.json') {
      const asset = body.assets[0];
      const id = `remote-${++next}`;
      assets.push({
        id,
        selected: true,
        original_file_name: asset.original_file_name,
        width: asset.width,
        height: asset.height,
        thumbnail_url: `https://imgproxy.pushd.com/${id}.jpg`
      });
      return reply({ successes: [{ id, local_identifier: asset.local_identifier }] });
    }
    for (const [action, apply] of [
      ['/select_asset', (a: any) => (a.selected = true)],
      ['/exclude_asset', (a: any) => (a.selected = false)],
      ['/remove_asset', (a: any) => assets.splice(assets.indexOf(a), 1)]
    ] as const) {
      if (route.endsWith(action)) {
        for (const { asset_id } of body.assets) {
          const found = assets.find((a) => a.id === asset_id);
          if (found) apply(found);
        }
        return reply({ number_failed: 0 });
      }
    }
    return reply({});
  };

  return {
    fetch: fetchImpl,
    calls,
    assets,
    failNext: (match: string, status: number, times = 1) => {
      for (let i = 0; i < times; i++) failures.push({ match, status });
    },
    hold(match: string) {
      let release!: () => void;
      holds.push({ match, gate: new Promise<void>((resolve) => (release = resolve)) });
      return release;
    },
    uploads: () => calls.filter((c) => c.url.host === 's3.amazonaws.com').length,
    paths: () => calls.map((c) => c.url.pathname)
  };
}
