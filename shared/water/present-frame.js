// r187 submits the scene and its fullscreen presentation in adjacent calls.
// Preserve command order and flush before any intervening queue write or fence.
export function batchPresentation(renderer, scene, plate) {
  const backend = renderer.backend;
  if (!backend.isWebGPUBackend) return;
  const queue = backend.device.queue;
  const render = renderer.render, finish = backend.finishRender;
  const methods = ['writeBuffer', 'writeTexture', 'copyExternalImageToTexture', 'onSubmittedWorkDone'];
  const saved = [], pending = [];
  let armed = false, collecting = false, previousTexture, submit;

  function flush() {
    if (pending.length) {
      submit.call(queue, pending);
      pending.length = 0;
    }
  }
  const guarded = methods.map((method, i) => function (...args) {
    flush();
    return saved[i].apply(queue, args);
  });
  function collect(commands) {
    for (const command of commands) pending.push(command);
  }
  backend.finishRender = function (context) {
    if (armed && context.renderTarget === plate && !collecting) {
      const texture = backend.get(plate.texture).texture;
      if (texture && texture === previousTexture) {
        collecting = true;
        submit = queue.submit;
        queue.submit = collect;
        methods.forEach((method, i) => {
          saved[i] = queue[method];
          queue[method] = guarded[i];
        });
      }
      previousTexture = texture;
    }
    return finish.call(this, context);
  };
  renderer.render = function (object, camera, ...args) {
    if (object !== scene || armed) return render.call(this, object, camera, ...args);
    armed = true;
    try {
      return render.call(this, object, camera, ...args);
    } finally {
      armed = false;
      if (collecting) {
        collecting = false;
        queue.submit = submit;
        methods.forEach((method, i) => { queue[method] = saved[i]; });
        flush();
      }
    }
  };
}
