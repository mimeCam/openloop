import Foundation

public let bottomItemId = "_bottom_"

public let nestedWorkflowMarker = ":"

public let rwSuffix = ":rw"

public struct PersonaRef: Sendable, Hashable {
    public let id: String
    public let isRW: Bool

    public init(id: String, isRW: Bool) {
        self.id = id
        self.isRW = isRW
    }
}

public func parsePersonaRef(_ input: String) -> PersonaRef {
    if input.hasPrefix(nestedWorkflowMarker) {
        return PersonaRef(id: input, isRW: false)
    }
    if input.hasSuffix(rwSuffix), input.count > rwSuffix.count {
        return PersonaRef(id: String(input.dropLast(rwSuffix.count)), isRW: true)
    }
    return PersonaRef(id: input, isRW: false)
}

public func needsSyntheticBottom<T>(levels: [[T]]) -> Bool {
    guard levels.notEmpty else { return true }
    return levels[levels.count - 1].count > 1
}

public struct ResumeLevelKey: Hashable, Sendable {
    public let level: Int
    public let realId: String

    public init(level: Int, realId: String) {
        self.level = level
        self.realId = realId
    }
}

public struct ResumeStepKey: Hashable, Sendable {
    public let level: Int
    public let realId: String
    public let ordinal: Int

    public init(level: Int, realId: String, ordinal: Int) {
        self.level = level
        self.realId = realId
        self.ordinal = ordinal
    }
}

public struct ResumeOrdinalCursor: Sendable {
    private var counts: [ResumeLevelKey: Int] = [:]

    public init() {}

    public mutating func assign(level: Int, realId: String) -> Int {
        let pair = ResumeLevelKey(level: level, realId: realId)
        let ordinal = counts[pair, default: 0]
        counts[pair] = ordinal + 1
        return ordinal
    }
}

public struct ResumeSkip: Sendable {
    public let outputs: [ResumeStepKey: String]
    public let blockedLevels: Set<Int>

    public init(outputs: [ResumeStepKey: String], blockedLevels: Set<Int>) {
        self.outputs = outputs
        self.blockedLevels = blockedLevels
    }

    public static let none = ResumeSkip(outputs: [:], blockedLevels: [])

    public func cachedOutput(level: Int, realId: String, ordinal: Int) -> String? {
        guard !blockedLevels.contains(level) else { return nil }
        return outputs[ResumeStepKey(level: level, realId: realId, ordinal: ordinal)]
    }
}

public let resumeMaxDepth = 10

public final class ResumeWalk {

    public struct Subtree {
        public let itemKeys: [ResumeStepKey]
        public let lastKey: ResumeStepKey?

        public init(itemKeys: [ResumeStepKey], lastKey: ResumeStepKey?) {
            self.itemKeys = itemKeys
            self.lastKey = lastKey
        }
    }

    private let rowsByKey: [ResumeLevelKey: [RunLog]]
    private let loadWorkflow: (String) async throws -> Workflow?
    private var consumed: [ResumeLevelKey: Int] = [:]
    private var cursor = ResumeOrdinalCursor()
    private var outputs: [ResumeStepKey: String] = [:]
    private var owners: [ResumeLevelKey: Set<[ResumeStepKey]>] = [:]
    private var subtreeItemKeys: [ResumeStepKey: [ResumeStepKey]] = [:]
    private var subtreeLastKey: [ResumeStepKey: ResumeStepKey] = [:]
    private var candidateOrder: [ResumeStepKey] = []

    public init(
        rowsByKey: [ResumeLevelKey: [RunLog]],
        loadWorkflow: @escaping (String) async throws -> Workflow? = { try await FileLoader.loadWorkflowById($0) }
    ) {
        self.rowsByKey = rowsByKey
        self.loadWorkflow = loadWorkflow
    }

    public func workflow(
        _ rawLevels: [[String]],
        baseLevel: Int,
        owner: [ResumeStepKey],
        depth: Int,
        visited: Set<String>
    ) async throws -> Subtree {
        var levels = rawLevels.filter { $0.notEmpty }
        if needsSyntheticBottom(levels: levels) {
            levels.append([bottomItemId])
        }

        var itemKeys: [ResumeStepKey] = []
        var lastKey: ResumeStepKey?

        for (levelIndex, level) in levels.enumerated() {
            let absoluteLevel = baseLevel + levelIndex
            for id in level {
                _ = try await registerItem(
                    id: id, absoluteLevel: absoluteLevel, owner: owner,
                    depth: depth, visited: visited,
                    itemKeys: &itemKeys, lastKey: &lastKey
                )
            }
        }

        return Subtree(itemKeys: itemKeys, lastKey: lastKey)
    }

    private func registerItem(
        id: String, absoluteLevel: Int, owner: [ResumeStepKey],
        depth: Int, visited: Set<String>,
        itemKeys: inout [ResumeStepKey], lastKey: inout ResumeStepKey?
    ) async throws -> ResumeStepKey {
        let realId = parsePersonaRef(id).id
        let pair = ResumeLevelKey(level: absoluteLevel, realId: realId)
        let ordinal = cursor.assign(level: absoluteLevel, realId: realId)
        let key = ResumeStepKey(level: absoluteLevel, realId: realId, ordinal: ordinal)
        owners[pair, default: []].insert(owner)

        if id.hasPrefix(nestedWorkflowMarker) {
            try await walkNested(
                id: id, key: key, absoluteLevel: absoluteLevel,
                owner: owner + [key], depth: depth, visited: visited,
                itemKeys: &itemKeys, lastKey: &lastKey
            )
            return key
        }

        let rows = rowsByKey[pair] ?? []
        let index = consumed[pair, default: 0]
        if index < rows.count {
            consumed[pair] = index + 1
            outputs[key] = rows[index].msg.output
        }
        itemKeys.append(key)
        lastKey = key
        return key
    }

    private func walkNested(
        id: String, key: ResumeStepKey, absoluteLevel: Int,
        owner: [ResumeStepKey], depth: Int, visited: Set<String>,
        itemKeys: inout [ResumeStepKey], lastKey: inout ResumeStepKey?
    ) async throws {
        let innerId = String(id.dropFirst(nestedWorkflowMarker.count))
        var inner = Subtree(itemKeys: [], lastKey: nil)
        if depth < resumeMaxDepth, !visited.contains(innerId),
           let innerWorkflow = try await loadWorkflow(innerId) {
            var innerVisited = visited
            innerVisited.insert(innerId)
            inner = try await workflow(
                innerWorkflow.levels,
                baseLevel: absoluteLevel,
                owner: owner,
                depth: depth + 1,
                visited: innerVisited
            )
        }
        subtreeItemKeys[key] = inner.itemKeys
        if let innerLast = inner.lastKey {
            subtreeLastKey[key] = innerLast
            candidateOrder.append(key)
        }
        itemKeys.append(key)
        itemKeys.append(contentsOf: inner.itemKeys)
        lastKey = inner.lastKey ?? key
    }

    public func finish() -> ResumeSkip {
        var blocked: Set<Int> = []
        for (pair, paths) in owners where paths.count > 1 {
            blocked.insert(pair.level)
        }

        for key in candidateOrder {
            guard let innerKeys = subtreeItemKeys[key], let last = subtreeLastKey[key] else { continue }
            let touched = Set(innerKeys.map(\.level))
            guard touched.isDisjoint(with: blocked),
                  innerKeys.allSatisfy({ outputs[$0] != nil }),
                  let output = outputs[last] else { continue }
            outputs[key] = output
        }

        return ResumeSkip(outputs: outputs, blockedLevels: blocked)
    }
}

public enum Resume {

    public static func buildSkip(
        levels: [[String]],
        rootId: String,
        logs: [RunLog],
        loadWorkflow: @escaping (String) async throws -> Workflow? = { try await FileLoader.loadWorkflowById($0) }
    ) async throws -> ResumeSkip {
        let walk = ResumeWalk(rowsByKey: groupRows(logs), loadWorkflow: loadWorkflow)
        _ = try await walk.workflow(levels, baseLevel: 0, owner: [], depth: 0, visited: [rootId])
        return walk.finish()
    }

    private static func groupRows(_ logs: [RunLog]) -> [ResumeLevelKey: [RunLog]] {
        var rowsByKey: [ResumeLevelKey: [RunLog]] = [:]
        for log in logs {
            guard let personaId = log.personaId, log.success, let level = log.level else { continue }
            rowsByKey[ResumeLevelKey(level: level, realId: personaId), default: []].append(log)
        }
        for key in Array(rowsByKey.keys) {
            rowsByKey[key]?.sort { $0.startedAt > $1.startedAt }
        }
        return rowsByKey
    }
}
