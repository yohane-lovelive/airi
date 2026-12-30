import type { EmbeddingTask } from './prefix'

import { AutoConfig, AutoModel, AutoTokenizer, env } from '@huggingface/transformers'

import { truncateAndNormalize, withPrefix } from './prefix'

export interface EmbeddingModelOptions {
  /** The Hugging Face repository of the ONNX weights. */
  modelId: string
  /** The weights to load. `q8` is the text model of 314 MB. */
  dtype: 'fp32' | 'q8' | 'q4'
  /** The folder that keeps the downloaded files across restarts. */
  cacheDir: string
  /** The threads of one step. Without it, ONNX Runtime uses each core, and waits on them with full load. */
  threads?: number
}

/** Turns texts into vectors. The app takes this shape, so tests give it a fake. */
export interface TextEmbedder {
  /** The signal tells that the caller left, so the embedder can stop early. */
  embed: (texts: readonly string[], task: EmbeddingTask, signal?: AbortSignal) => Promise<number[][]>
}

type LoadedModel = Awaited<ReturnType<typeof AutoModel.from_pretrained>>
type LoadedTokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>

/**
 * EmbeddingGemma 2 with its text path only. The vision and audio encoders stay unloaded, which keeps the download
 * and the memory at the text model.
 *
 * Use when:
 * - The embedder service starts. It loads one model and keeps it for its life.
 *
 * Expects:
 * - One call at a time. `EmbeddingQueue` orders the calls of a service.
 */
export class EmbeddingGemmaModel implements TextEmbedder {
  private constructor(private readonly model: LoadedModel, private readonly tokenizer: LoadedTokenizer) {}

  static async load(options: EmbeddingModelOptions) {
    env.cacheDir = options.cacheDir
    env.allowLocalModels = false
    const config = await AutoConfig.from_pretrained(options.modelId)
    // The ONNX model card loads the text path this way: without these configs the encoders are not loaded.
    Object.assign(config, { vision_config: null, audio_config: null })
    const model = await AutoModel.from_pretrained(options.modelId, {
      config,
      device: 'cpu',
      dtype: options.dtype,
      ...(options.threads ? { session_options: { intraOpNumThreads: options.threads, interOpNumThreads: 1 } } : {}),
    })
    const tokenizer = await AutoTokenizer.from_pretrained(options.modelId)
    return new EmbeddingGemmaModel(model, tokenizer)
  }

  async embed(texts: readonly string[], task: EmbeddingTask) {
    const inputs = await this.tokenizer(texts.map(text => withPrefix(text, task)), { padding: true, truncation: true })
    const { sentence_embedding: embedding } = await this.model(inputs)
    const [rows, width] = embedding.dims
    const values = embedding.data as Float32Array
    return Array.from({ length: rows }, (_, row) => truncateAndNormalize(values.subarray(row * width, (row + 1) * width)))
  }
}
