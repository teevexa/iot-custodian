// Isolation Forest (Liu, Ting & Zhou, 2008) implemented directly in
// TypeScript so it can train and score in-process inside a Supabase edge
// function — no external ML runtime. Unsupervised: each tree isolates
// points via recursive random splits, and points that isolate in fewer
// splits (a shorter average path length across the forest) are the
// anomalies. Scored on ALL of a device type's numeric metrics jointly,
// this is what catches a correlated anomaly across several metrics at once
// (e.g. temperature and humidity moving together in a way that never has
// before) — something the per-metric EWMA baseline structurally can't see,
// since it scores each metric independently.

interface LeafNode {
  size: number
}

interface SplitNode {
  feature: number
  splitValue: number
  left: TreeNode
  right: TreeNode
}

type TreeNode = LeafNode | SplitNode

function isLeaf(node: TreeNode): node is LeafNode {
  return (node as SplitNode).feature === undefined
}

export interface IsolationForestModel {
  trees: TreeNode[]
  subsampleSize: number
  featureNames: string[]
}

const EULER_MASCHERONI = 0.5772156649015329

function harmonic(i: number): number {
  if (i <= 0) return 0
  return Math.log(i) + EULER_MASCHERONI
}

// Average path length of an unsuccessful search in a binary search tree
// over n points — the normalization constant that turns a raw average
// path length into a 0..1 anomaly score.
function averagePathLength(n: number): number {
  if (n <= 1) return 0
  if (n === 2) return 1
  return 2 * harmonic(n - 1) - (2 * (n - 1)) / n
}

const DEFAULT_NUM_TREES = 100
const DEFAULT_SUBSAMPLE_SIZE = 256

function buildTree(data: number[][], featureCount: number, depth: number, maxDepth: number): TreeNode {
  if (depth >= maxDepth || data.length <= 1) {
    return { size: data.length }
  }

  // Try a handful of random feature/split combinations looking for one
  // that actually divides the data; if every feature is constant across
  // this subset, stop here rather than looping forever.
  for (let attempt = 0; attempt < featureCount * 2; attempt++) {
    const feature = Math.floor(Math.random() * featureCount)
    let min = Infinity
    let max = -Infinity
    for (const row of data) {
      const v = row[feature]
      if (v < min) min = v
      if (v > max) max = v
    }
    if (min === max) continue

    const splitValue = min + Math.random() * (max - min)
    const left: number[][] = []
    const right: number[][] = []
    for (const row of data) {
      if (row[feature] < splitValue) left.push(row)
      else right.push(row)
    }
    if (left.length === 0 || right.length === 0) continue

    return {
      feature,
      splitValue,
      left: buildTree(left, featureCount, depth + 1, maxDepth),
      right: buildTree(right, featureCount, depth + 1, maxDepth),
    }
  }

  return { size: data.length }
}

export function fitIsolationForest(
  samples: number[][],
  featureNames: string[],
  options: { numTrees?: number; subsampleSize?: number } = {}
): IsolationForestModel {
  const numTrees = options.numTrees ?? DEFAULT_NUM_TREES
  const subsampleSize = Math.min(options.subsampleSize ?? DEFAULT_SUBSAMPLE_SIZE, samples.length)
  const maxDepth = Math.ceil(Math.log2(Math.max(subsampleSize, 2)))
  const featureCount = featureNames.length

  const trees: TreeNode[] = []
  for (let t = 0; t < numTrees; t++) {
    const shuffled = [...samples]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    trees.push(buildTree(shuffled.slice(0, subsampleSize), featureCount, 0, maxDepth))
  }

  return { trees, subsampleSize, featureNames }
}

function pathLength(node: TreeNode, point: number[], depth: number, contributions: number[]): number {
  if (isLeaf(node)) {
    return depth + averagePathLength(node.size)
  }
  // A split near the root that already separates this point out is a
  // stronger signal than one near the leaves — weight each feature's
  // contribution by how early (shallow) it split the point away.
  contributions[node.feature] += 1 / (depth + 1)
  const branch = point[node.feature] < node.splitValue ? node.left : node.right
  return pathLength(branch, point, depth + 1, contributions)
}

export interface ScoreResult {
  score: number
  topFeatures: { feature: string; contribution: number }[]
}

export function scoreIsolationForest(model: IsolationForestModel, point: number[]): ScoreResult {
  const contributions = new Array(model.featureNames.length).fill(0)
  let totalPathLength = 0
  for (const tree of model.trees) {
    totalPathLength += pathLength(tree, point, 0, contributions)
  }
  const avgPathLength = totalPathLength / model.trees.length
  const c = averagePathLength(model.subsampleSize)
  const score = c > 0 ? Math.pow(2, -avgPathLength / c) : 0

  const contributionTotal = contributions.reduce((a, b) => a + b, 0) || 1
  const topFeatures = model.featureNames
    .map((feature, i) => ({ feature, contribution: contributions[i] / contributionTotal }))
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3)
    .filter((f) => f.contribution > 0)

  return { score, topFeatures }
}
