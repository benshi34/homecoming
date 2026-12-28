# Third-party data

`services.json` is built by `scripts/build_services.py` from two MIT-licensed community directories, `service_icons.json` by `scripts/build_icons.mjs` from Simple Icons (CC0), and `world_land.json` by `scripts/build_world.py` from Natural Earth (public domain). Their notices follow. Last, what comes inside Homecoming.app to run it. Everyone's licenses, whole, are in the app's Help menu, under Acknowledgements (`Resources/licenses`, put together by `scripts/licenses.mjs`).

## JustDeleteMe

https://github.com/jdm-contrib/jdm (service names, domains, privacy emails)

```
The MIT License (MIT)

Copyright (c) 2013-2020 Robb Lewis, The JDM Contrib Team, & various contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```

## JustGetMyData

https://github.com/justgetmydata/jgmd (data-request pages and steps)

```
The MIT License (MIT)

Copyright (c) 2020-2021 The JGMD Contrib Team, & various contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```

## Simple Icons

https://github.com/simple-icons/simple-icons (the brand logos in `service_icons.json`, built by `scripts/build_icons.mjs`
from the `simple-icons` npm package; only the logos released under CC0 are used)

```
CC0 1.0 Universal: the person who associated a work with this deed has dedicated the work to the public domain by
waiving all of his or her rights to the work worldwide under copyright law. https://creativecommons.org/publicdomain/zero/1.0/
```

The logos are trademarks of their owners and are shown only to name each service, as Simple Icons' disclaimer
(https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md) asks.

## Natural Earth, via world-atlas

`world_land.json` (the Explore page's map) is built by `scripts/build_world.py` from world-atlas 2.0.2
(https://github.com/topojson/world-atlas), which packages Natural Earth's 1:50m land (public domain,
https://www.naturalearthdata.com).

```
Copyright 2013-2019 Michael Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

## The packages for Train Your Own

Built into Homecoming.app (`Resources/tinker-packages`) by `scripts/training_packages.mjs`, from the wheels pinned in
`scripts/training_requirements.txt`, as they are but for their tests, type stubs and command-line tools. Each one's license
and notices are beside it, in its `.dist-info` folder.

| Package | License |
|---|---|
| tinker 0.38.0 (Thinking Machines Lab) | Apache-2.0 |
| tml-renderers 0.4.0 (Thinking Machines Lab) | Apache-2.0 (`NOTICE`; what's compiled into it is in `THIRD_PARTY_LICENSES.md`) |
| numpy 2.5.4 | BSD-3-Clause, with 0BSD, MIT, Zlib and CC0-1.0 parts. It carries OpenBLAS (BSD-3-Clause) and GCC's runtime libraries (GPL-3.0 with the GCC Runtime Library Exception; libquadmath is LGPL-2.1) |
| protobuf 7.36.2 | BSD-3-Clause |
| pydantic 2.14.3, pydantic-core 2.50.4, annotated-types 0.8.0, typing-inspection 0.4.5 | MIT |
| typing-extensions 4.16.0 | PSF-2.0 |
| httpx 0.28.1, httpcore 1.0.9 | BSD-3-Clause |
| h2 4.4.1, hpack 4.2.0, hyperframe 6.1.0, h11 0.16.0 | MIT |
| anyio 4.16.0 | MIT |
| sniffio 1.3.1 | MIT or Apache-2.0 |
| idna 3.20 | BSD-3-Clause |
| certifi 2026.10.23 (Mozilla's certificate authorities) | MPL-2.0 |
| distro 1.9.0 | Apache-2.0 |
| pyqwest 0.13.0 | MIT |
| opentelemetry-api 1.45.2 | Apache-2.0 |
| orjson 3.13.0 | MPL-2.0 and (Apache-2.0 or MIT) |
| zstandard 0.25.0 | BSD-3-Clause |

`libtorch_cpu.dylib` beside them is Homecoming's own (`native/no_torch.c`): PyTorch's names with nothing behind them, not PyTorch.

## What the app runs on

[Electron](https://www.electronjs.org) (MIT), with Chromium and Node.js in it. The window is drawn with
[React](https://react.dev) (MIT).

[Python](https://www.python.org) (PSF-2.0), as built by [python-build-standalone](https://github.com/astral-sh/python-build-standalone),
with the libraries it uses: OpenSSL (Apache-2.0), SQLite (public domain), Expat and libffi (MIT), mpdecimal (BSD-2-Clause),
XZ Utils' liblzma (0BSD), bzip2 (bzip2-1.0.6) and Zstandard (BSD-3-Clause).

[iLEAPP](https://github.com/abrignoni/iLEAPP) (MIT) reads the iPhone's backup, run as a program of its own with the
packages it needs. Some of those have licenses that ask for more:

| Package | License | Source |
|---|---|---|
| pillow-heif 1.8.0, with x265, libheif and libde265 | GPL-2.0 (x265), LGPL-3.0 (libheif, libde265) | https://github.com/bigcat88/pillow_heif, https://bitbucket.org/multicoreware/x265_git, https://github.com/strukturag/libheif, https://github.com/strukturag/libde265 |
| simplekml 1.3.6 | LGPL-3.0-or-later | in the app, as Python |
| pytypedstream 0.1.0 | LGPL-3.0-or-later | in the app, as Python |
