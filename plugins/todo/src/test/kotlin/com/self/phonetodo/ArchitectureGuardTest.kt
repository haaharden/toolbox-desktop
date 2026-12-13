package com.self.phonetodo

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Automated architecture guard enforcing ZERO package-level cycles and clean one-way layers
 * across `com.self.phonetodo.*`.
 */
class ArchitectureGuardTest {

    @Test
    fun sourcePackages_haveZeroDependencyCycles_andRespectLayerBoundaries() {
        val srcRoot = locateKotlinSourceRoot()
        assertTrue("Could not locate kotlin source root at ${srcRoot.absolutePath}", srcRoot.isDirectory)

        val importRegex = Regex("""^import\s+com\.self\.phonetodo\.([a-zA-Z0-9_.*]+)""", RegexOption.MULTILINE)
        val pkgDeps = mutableMapOf<String, MutableSet<String>>()
        val fileDeps = mutableMapOf<String, Set<String>>()

        srcRoot.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .forEach { file ->
                val rel = file.relativeTo(srcRoot).path.replace('\\', '/')
                val pkg = rel.substringBeforeLast('/', missingDelimiterValue = "").substringBefore('/').ifEmpty { "(root)" }
                val text = file.readText(Charsets.UTF_8)
                val imports = importRegex.findAll(text)
                    .map { it.groupValues[1] }
                    .filterNot { it == "BuildConfig" || it == "R" || it.startsWith("R.") }
                    .toSet()
                fileDeps[rel] = imports

                val targets = pkgDeps.getOrPut(pkg) { mutableSetOf() }
                for (imp in imports) {
                    val first = imp.substringBefore('.')
                    val targetPkg = if (first.firstOrNull()?.isUpperCase() == true) "(root)" else first
                    if (targetPkg != pkg) {
                        targets.add(targetPkg)
                    }
                }
            }

        // 1. Detect ANY package cycle (2-node or multi-node) via DFS
        val visited = mutableSetOf<String>()
        val inStack = mutableSetOf<String>()
        val cycles = mutableListOf<List<String>>()

        fun dfs(node: String, path: List<String>) {
            visited.add(node)
            inStack.add(node)
            for (next in pkgDeps[node].orEmpty().sorted()) {
                if (next in inStack) {
                    cycles.add(path.subList(path.indexOf(next), path.size) + next)
                } else if (next !in visited) {
                    dfs(next, path + next)
                }
            }
            inStack.remove(node)
        }

        for (pkg in pkgDeps.keys.sorted()) {
            if (pkg !in visited) dfs(pkg, listOf(pkg))
        }
        assertTrue(
            "Detected circular package dependencies:\n${cycles.joinToString("\n") { it.joinToString(" -> ") }}",
            cycles.isEmpty(),
        )

        // 2. Enforce clean one-way layer boundaries
        assertTrue("model must have zero internal package deps: ${pkgDeps["model"]}", pkgDeps["model"].orEmpty().isEmpty())
        assertTrue(
            "domain must only depend on model, found: ${pkgDeps["domain"]}",
            pkgDeps["domain"].orEmpty().all { it == "model" },
        )
        assertFalse("data must not depend on reminder", "reminder" in pkgDeps["data"].orEmpty())
        assertFalse("data must not depend on sync", "sync" in pkgDeps["data"].orEmpty())
        assertFalse("ui must not depend on reminder", "reminder" in pkgDeps["ui"].orEmpty())
        assertFalse("ui must not depend on service", "service" in pkgDeps["ui"].orEmpty())

        // 3. No sub-package may import root MainActivity or PhoneTodoApp
        for ((rel, imports) in fileDeps) {
            if ('/' !in rel) continue
            assertFalse("$rel must not import MainActivity", "MainActivity" in imports)
            assertFalse("$rel must not import PhoneTodoApp", "PhoneTodoApp" in imports)
        }
    }

    private fun locateKotlinSourceRoot(): File {
        val candidates = listOf(
            File("src/main/kotlin/com/self/phonetodo"),
            File("app/src/main/kotlin/com/self/phonetodo"),
        )
        return candidates.firstOrNull { it.isDirectory } ?: candidates.first()
    }
}
