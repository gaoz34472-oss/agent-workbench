param(
    [Parameter(Mandatory=$true)][string]$NodePath,
    [Parameter(Mandatory=$true)][string]$EntryPath,
    [Parameter(Mandatory=$true)][string]$InputPath,
    [Parameter(Mandatory=$true)][string]$OutputPath,
    [Parameter(Mandatory=$true)][string]$Extension
)
$ErrorActionPreference = 'Stop'
# A Windows job caps private committed memory, including native PDF buffers.
# The child waits on stdin, so no document is opened before assignment succeeds.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ReferenceParserJob {
    [StructLayout(LayoutKind.Sequential)] public struct BasicLimits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] public struct IoCounters {
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
    }
    [StructLayout(LayoutKind.Sequential)] public struct ExtendedLimits {
        public BasicLimits Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemory, PeakJobMemory;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimits limits, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
    public static IntPtr Create() {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Exception("Cannot create parser job");
        ExtendedLimits limits = new ExtendedLimits();
        limits.Basic.Flags = 0x100 | 0x2000;
        limits.ProcessMemoryLimit = new UIntPtr(384UL * 1024 * 1024);
        if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits)))) {
            CloseHandle(job); throw new Exception("Cannot set parser memory limit");
        }
        return job;
    }
}
'@
$jobHandle = [IntPtr]::Zero
$parserProcess = $null
try {
    $jobHandle = [ReferenceParserJob]::Create()
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $NodePath
    $quoted = @($EntryPath,$InputPath,$OutputPath,$Extension) | ForEach-Object { '"' + $_.Replace('"','\"') + '"' }
    $startInfo.Arguments = '--max-old-space-size=192 ' + ($quoted -join ' ')
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $parserProcess = [Diagnostics.Process]::Start($startInfo)
    if (-not [ReferenceParserJob]::AssignProcessToJobObject($jobHandle,$parserProcess.Handle)) { throw 'Cannot isolate the document parser' }
    $stdout = $parserProcess.StandardOutput.ReadToEndAsync()
    $stderr = $parserProcess.StandardError.ReadToEndAsync()
    $parserProcess.StandardInput.WriteLine('start')
    $parserProcess.StandardInput.Close()
    $parserProcess.WaitForExit()
    $null = $stdout.Result
    $null = $stderr.Result
    exit $parserProcess.ExitCode
} catch {
    [Console]::Error.WriteLine('The isolated document parser failed. Please split or simplify the document.')
    exit 1
} finally {
    if ($jobHandle -ne [IntPtr]::Zero) { $null = [ReferenceParserJob]::CloseHandle($jobHandle) }
    if ($parserProcess) { try { if (-not $parserProcess.HasExited) { $parserProcess.Kill() } } catch {}; $parserProcess.Dispose() }
}
