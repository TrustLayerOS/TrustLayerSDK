# SDK support and release policy

This policy distinguishes declared compatibility from compatibility that is
actually tested. Update it together with package metadata, CI, and release
notes.

## Tested support matrix

| Surface | Declared support | Automated evidence | Limitations |
|---|---|---|---|
| TypeScript / Node.js | Node.js 22+ | CI tests Node 22.x, 24.x, and 26.x; runs tests, typecheck, build, and package dry-run | Versions outside the matrix are not claimed as tested. |
| Python | Python 3.11+ | CI tests Python 3.11–3.14; installs the package, runs tests, and builds wheel/sdist | There is no upper bound in package metadata; versions above 3.14 are untested until CI covers them. |
| React adapter | Optional peer dependency `react >=18` | SDK build and tests use React 18; dashboard separately builds against React 19 | The SDK does not yet run a consumer test matrix for each React major. |
| Browser IIFE | Bundle is built as a package artifact | CI verifies the generated IIFE and runs `npm pack --dry-run` | No real-browser or browser-version matrix is currently run. |
| Mobile adapter | Package entry point is built | TypeScript build covers the adapter source | Native iOS/Android lifecycle, permissions, and store/runtime behavior are not validated; treat mobile support as experimental. |

CI is the source of truth for tested versions. A declared lower bound is not
evidence that every platform or optional integration has been validated.

## API and package compatibility

- The TrustLayerOS API is versioned by URL (`/v1`). Additive response fields
  may be introduced within a version; incompatible request or response
  changes require a new API version and coordinated SDK support.
- TypeScript and Python SDK releases should track the same public SDK version
  unless release notes explicitly explain a platform-specific exception.
- Before version 1.0, breaking SDK changes may be released in a new `0.y`
  minor version and must be called out prominently. After 1.0, follow SemVer:
  patch for compatible fixes, minor for additive features, and major for
  breaking changes.
- Keep changelog entries and migration guidance for behavior changes,
  removals, and renamed fields. Do not silently change score meaning or
  recommendation semantics.

## Deprecation and removal

1. Announce a deprecation in release notes and public documentation, with the
   replacement and migration steps.
2. Keep the deprecated API available for at least one subsequent minor
   release and 90 days before removal, whichever is longer.
3. Use a new API major version for incompatible server contract changes.
4. A security, legal, or urgent safety issue may require a shorter window;
   explain the exception and migration path in the release notice.

## Release gate

Do not publish an SDK release unless the relevant CI matrices pass, package
artifacts build, the JavaScript package dry-run succeeds, the Python wheel and
source distribution build, and release notes match the actual API behavior.
Current CI gates npm advisories at high severity; remaining low/moderate
development dependency advisories must be reviewed rather than represented as
zero risk.
