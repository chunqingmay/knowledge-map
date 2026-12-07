using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

/** 项目目录的兼容入口，只启动完整桌面软件。 */
internal static class Program {
    // 定位随项目生成的独立软件目录并打开桌面窗口，缺少完整目录时显示错误。
    [STAThread]
    private static void Main() {
        try {
            string executable = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dist", "知野", "知野.exe");
            if (!File.Exists(executable)) throw new FileNotFoundException("找不到完整的知野软件目录，请重新解压软件包后使用。", executable);
            Process.Start(new ProcessStartInfo(executable) {
                WorkingDirectory = Path.GetDirectoryName(executable),
                UseShellExecute = false
            });
        } catch (Exception error) {
            MessageBox.Show(error.Message, "知野无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
