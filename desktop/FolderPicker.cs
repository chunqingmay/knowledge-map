using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class FolderPicker {
 [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
 private class FileOpenDialog {}
 [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 // 系统 COM 方法顺序必须与 IFileDialog 虚表一致；即使当前未调用的方法也需要保留声明。
 private interface IFileDialog {
  // 显示原生选择窗口，返回 HRESULT 以区分成功、用户取消与错误。
  [PreserveSig] int Show(IntPtr owner);
  // 设置文件类型过滤器的数量及原生过滤器列表。
  void SetFileTypes(uint count, IntPtr filters);
  // 按索引选择默认文件类型过滤器。
  void SetFileTypeIndex(uint index);
  // 读取当前文件类型过滤器的索引。
  void GetFileTypeIndex(out uint index);
  // 注册窗口事件接收器，返回供取消订阅使用的标识。
  void Advise(IntPtr events, out uint cookie);
  // 根据订阅标识解除窗口事件接收器。
  void Unadvise(uint cookie);
  // 设置目录选择、真实文件路径和已存在位置等系统选项标志。
  void SetOptions(uint options);
  // 读取当前系统选项，供追加选择目录相关标志。
  void GetOptions(out uint options);
  // 设置窗口首次显示时使用的默认目录对象。
  void SetDefaultFolder(IShellItem folder);
  // 将选择器当前目录切换到指定系统目录对象。
  void SetFolder(IShellItem folder);
  // 返回选择器当前所在的系统目录对象。
  void GetFolder(out IShellItem folder);
  // 读取窗口中当前高亮的系统条目。
  void GetCurrentSelection(out IShellItem item);
  // 设置选择器的文件名输入内容。
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
  // 读取选择器的文件名输入内容。
  void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
  // 设置原生窗口标题，说明本次操作关联资料文件夹。
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
  // 设置确认按钮的显示文字。
  void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
  // 设置文件名输入区域的标签文字。
  void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
  // 取得用户确认选择的系统条目；调用方负责释放其 COM 引用。
  void GetResult(out IShellItem item);
 }
 [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 private interface IShellItem {
  // 将系统条目绑定到指定处理接口，返回原生接口指针。
  void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
  // 取得当前系统条目的父对象。
  void GetParent(out IShellItem parent);
  // 按指定格式取得条目显示名或文件系统路径；返回的内存由调用方释放。
  void GetDisplayName(uint format, out IntPtr name);
  // 根据属性掩码取得条目的系统属性。
  void GetAttributes(uint mask, out uint attributes);
  // 按比较提示对两个系统条目排序，返回相对顺序。
  void Compare(IShellItem other, uint hint, out int order);
 }
 // 调用 Windows API 返回当前前台窗口的原生句柄。
 [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
 [STAThread]
 // 读取结果文件路径参数，显示原生目录选择器并将选择或取消结果写入 UTF-8 文件；失败写入 .error，最后释放 COM 对象。
 static void Main(string[] args) {
  if(args.Length != 1) return;
  object dialogObject = null;
  IShellItem item = null;
  string stage = "初始化窗口";
  try {
   Application.EnableVisualStyles();
   Application.OleRequired();
   dialogObject = new FileOpenDialog();
   var dialog = (IFileDialog)dialogObject;
   uint options; dialog.GetOptions(out options);
   // Native Explorer dialog: folders only, filesystem paths, existing locations.
   dialog.SetOptions(options | 0x20u | 0x40u | 0x800u);
   dialog.SetTitle("知野 · 选择要关联的资料文件夹");
   dialog.SetOkButtonLabel("选择文件夹");
   stage = "显示系统文件夹选择窗口"; int hr = dialog.Show(IntPtr.Zero);
   string selected = "";
   if(hr != unchecked((int)0x800704C7)) {
    Marshal.ThrowExceptionForHR(hr);
    stage = "读取所选文件夹"; dialog.GetResult(out item);
    IntPtr name;
    item.GetDisplayName(0x80058000u, out name);
    try { selected = Marshal.PtrToStringUni(name); }
    finally { Marshal.FreeCoTaskMem(name); }
   }
   File.WriteAllText(args[0], selected, new UTF8Encoding(false));
  } catch(Exception ex) {
   File.WriteAllText(args[0]+".error", stage + "：" + ex.ToString(), new UTF8Encoding(false));
   Environment.ExitCode = 1;
  } finally {
   if(item != null) Marshal.ReleaseComObject(item);
   if(dialogObject != null) Marshal.ReleaseComObject(dialogObject);
  }
 }
}


