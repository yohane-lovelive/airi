/// <reference types="vite/client" />
/**
 * The address of the audio worklet of wLipSync as a file of the build.
 *
 * wLipSync loads this worklet from a `data:` address. A page with a strict content security policy refuses that, and it
 * can load this file instead.
 */
export { default as wlipsyncProcessorUrl } from 'wlipsync/audio-processor.js?url&no-inline'
