# Third-party notices

## ts-fsrs

The FSRS-6 formulas and default parameters in
`src/domain/scheduler/fsrs.ts` are adapted from
[ts-fsrs v5.4.1](https://github.com/open-spaced-repetition/ts-fsrs/tree/v5.4.1).

MIT License

Copyright (c) 2026 Open Spaced Repetition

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

## English pronunciation audio

The English clips were generated with [Kokoro-82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M),
voice `af_heart`, using [Misaki](https://github.com/hexgrad/misaki) for American
English pronunciations and [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx)
for offline synthesis. The app ships the resulting recordings.

## Russian pronunciation audio

The optional spelling hints use recordings synthesized with [Piper](https://github.com/OHF-Voice/piper1-gpl)
and the [Russian Denis medium voice](https://huggingface.co/rhasspy/piper-voices/tree/main/ru/ru_RU/denis/medium).
