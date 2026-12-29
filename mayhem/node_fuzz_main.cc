// libFuzzer harness that embeds Node.js (libnode) and feeds each input to a JS function that drives the
// node-gtk addon through its public JS API. The JS module is named at build time by -DFUZZ_JS="<file>".
// The addon (built with ASan/UBSan/SanCov by build.sh) is loaded into this process by require().
#include <node.h>
#include <uv.h>
#include <v8.h>

#include <cstdint>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <string>
#include <vector>

#ifndef FUZZ_JS
#error "define FUZZ_JS"
#endif

static std::unique_ptr<node::MultiIsolatePlatform> g_platform;
static std::unique_ptr<node::CommonEnvironmentSetup> g_setup;
static v8::Global<v8::Function> g_fn;

extern "C" int LLVMFuzzerInitialize(int *, char ***) {
  std::vector<std::string> args{"node"};
  auto result = node::InitializeOncePerProcess(
      args, {node::ProcessInitializationFlags::kNoInitializeV8,
             node::ProcessInitializationFlags::kNoInitializeNodeV8Platform});
  if (result->early_return() != 0) {
    for (auto &e : result->errors()) fprintf(stderr, "%s\n", e.c_str());
    exit(result->exit_code());
  }
  g_platform = node::MultiIsolatePlatform::Create(1);
  v8::V8::InitializePlatform(g_platform.get());
  v8::V8::Initialize();
  std::vector<std::string> errors;
  g_setup = node::CommonEnvironmentSetup::Create(g_platform.get(), &errors, result->args(),
                                                 result->exec_args());
  if (!g_setup) {
    for (auto &e : errors) fprintf(stderr, "%s\n", e.c_str());
    exit(1);
  }
  v8::Isolate *isolate = g_setup->isolate();
  v8::Locker locker(isolate);
  v8::Isolate::Scope isolate_scope(isolate);
  v8::HandleScope handle_scope(isolate);
  v8::Context::Scope context_scope(g_setup->context());
  std::string script =
      "globalThis.__fuzz = require('module').createRequire('/mayhem/')('" FUZZ_JS "');";
  node::LoadEnvironment(g_setup->env(), script);
  v8::Local<v8::Value> f;
  if (!g_setup->context()->Global()->Get(g_setup->context(),
          v8::String::NewFromUtf8Literal(isolate, "__fuzz")).ToLocal(&f) || !f->IsFunction()) {
    fprintf(stderr, "harness JS did not export a function\n");
    exit(1);
  }
  g_fn.Reset(isolate, f.As<v8::Function>());
  return 0;
}

extern "C" int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size) {
  v8::Isolate *isolate = g_setup->isolate();
  v8::Locker locker(isolate);
  v8::Isolate::Scope isolate_scope(isolate);
  v8::HandleScope handle_scope(isolate);
  v8::Local<v8::Context> ctx = g_setup->context();
  v8::Context::Scope context_scope(ctx);
  v8::TryCatch try_catch(isolate);
  v8::Local<v8::ArrayBuffer> ab = v8::ArrayBuffer::New(isolate, size);
  if (size) memcpy(ab->GetBackingStore()->Data(), data, size);
  v8::Local<v8::Value> argv[1] = {v8::Uint8Array::New(ab, 0, size)};
  v8::Local<v8::Value> res;
  bool reject = g_fn.Get(isolate)->Call(ctx, ctx->Global(), 1, argv).ToLocal(&res) && res->IsInt32() &&
                res.As<v8::Int32>()->Value() == -1;
  // JS exceptions are the binding's normal rejection of bad input; native crashes are the findings.
  uv_run(g_setup->event_loop(), UV_RUN_NOWAIT);
  g_platform->DrainTasks(isolate);
  // A harness module returns -1 to reject an input that breaks the library's documented contract.
  return reject ? -1 : 0;
}
