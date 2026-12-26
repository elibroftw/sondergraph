using Sondergraph.Core;
using Sondergraph.Workspaces;

namespace Sondergraph.Workspaces.Tests;

public sealed class WorkspaceDiscoveryTests : IDisposable
{
    private readonly TempTree _tree = new();

    public void Dispose() => _tree.Dispose();

    /// <summary>
    /// Discovery and the environment override must not leak between tests.
    /// </summary>
    private static void ClearOverride() =>
        Environment.SetEnvironmentVariable(Workspace.EnvironmentVariable, null);

    private Workspace InitialiseAt(string relative)
    {
        var root = _tree.CreateDirectory(relative);
        var created = Workspace.Create(root);
        Assert.True(created.IsOk, created.Message);
        return created.ValueOrThrow();
    }

    [Fact]
    public void Picker_initializes_empty_folders_and_reopens_their_data_directory()
    {
        var path = _tree.CreateDirectory("New contacts ü");
        var created = Workspace.OpenFolder(path).ValueOrThrow();
        Assert.True(created.Validate().IsOk);
        Assert.Equal(path, Workspace.OpenFolder(created.DataDirectory).ValueOrThrow().Root);
    }

    [Fact]
    public void Picker_leaves_unrelated_and_missing_directories_alone()
    {
        var path = _tree.CreateDirectory("documents");
        _tree.WriteFile("documents/existing.txt", "keep");
        Assert.False(Workspace.OpenFolder(path).IsOk);
        Assert.False(Directory.Exists(Path.Combine(path, "data")));
        var missing = Path.Combine(path, "missing");
        Assert.False(Workspace.OpenFolder(missing).IsOk);
        Assert.False(Directory.Exists(missing));
    }

    [Fact]
    public void Finds_workspace_in_current_directory()
    {
        ClearOverride();
        var workspace = InitialiseAt("ws");

        var found = Workspace.Locate(workspace.Root);

        Assert.True(found.IsOk, found.Message);
        Assert.Equal(workspace.Root, found.ValueOrThrow().Root);
    }

    [Fact]
    public void Finds_workspace_from_a_nested_subdirectory()
    {
        ClearOverride();
        var workspace = InitialiseAt("ws");
        var nested = _tree.CreateDirectory("ws/data/people/deep/deeper");

        var found = Workspace.Locate(nested);

        Assert.True(found.IsOk, found.Message);
        Assert.Equal(workspace.Root, found.ValueOrThrow().Root);
    }

    [Fact]
    public void Fails_when_no_workspace_exists()
    {
        ClearOverride();
        var lonely = _tree.CreateDirectory("nowhere");

        var found = Workspace.Locate(lonely);

        Assert.False(found.IsOk);
        Assert.Equal(ErrorCode.WorkspaceNotFound, found.Code);
        // The hint is the actionable part; assert it points somewhere useful.
        Assert.Contains("sg init", found.Hint);
    }

    [Fact]
    public void Nearest_workspace_wins_when_nested()
    {
        ClearOverride();
        var outer = InitialiseAt("outer");
        // A workspace inside a workspace: the inner one must win, like a nested git repo.
        var innerRoot = _tree.CreateDirectory("outer/data/inner");
        var inner = Workspace.Create(innerRoot);
        Assert.True(inner.IsOk);

        var found = Workspace.Locate(innerRoot);

        Assert.True(found.IsOk, found.Message);
        Assert.Equal(innerRoot, found.ValueOrThrow().Root);
        Assert.NotEqual(outer.Root, found.ValueOrThrow().Root);
    }

    [Fact]
    public void Environment_override_wins_over_discovery_but_not_over_an_explicit_path()
    {
        // Precedence: explicit argument, then the environment variable, then discovery
        // upwards from the current directory.
        //
        // The environment variable used to beat even an explicit argument, which meant
        // Locate("/elsewhere") silently returned the overridden workspace. The web UI's
        // "switch data directory" then reported success while changing nothing.
        var discovered = InitialiseAt("discovered");
        var overridden = InitialiseAt("overridden");

        try
        {
            Environment.SetEnvironmentVariable(Workspace.EnvironmentVariable, overridden.Root);

            // No argument: the override applies.
            var byOverride = Workspace.Locate();
            Assert.True(byOverride.IsOk, byOverride.Message);
            Assert.Equal(overridden.Root, byOverride.ValueOrThrow().Root);

            // An explicit argument wins.
            var byArgument = Workspace.Locate(discovered.Root);
            Assert.True(byArgument.IsOk, byArgument.Message);
            Assert.Equal(discovered.Root, byArgument.ValueOrThrow().Root);
        }
        finally
        {
            ClearOverride();
        }
    }

    [Fact]
    public void Environment_override_pointing_nowhere_reports_it()
    {
        var missing = Path.Combine(_tree.Root, "does-not-exist");

        try
        {
            Environment.SetEnvironmentVariable(Workspace.EnvironmentVariable, missing);

            // No explicit argument, so the override is what gets resolved - and it points
            // nowhere, which must be reported rather than silently falling back.
            var found = Workspace.Locate();

            Assert.False(found.IsOk);
            Assert.Equal(ErrorCode.WorkspaceNotFound, found.Code);
            // The message must name the variable, since that is what the user set.
            Assert.Contains(Workspace.EnvironmentVariable, found.Message);
        }
        finally
        {
            ClearOverride();
        }
    }
}
