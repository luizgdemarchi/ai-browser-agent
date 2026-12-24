# A plain native window that records what really reached it.
param([string]$Log, [string]$Title = 'Pata Alvo', [int]$X = 60, [int]$Y = 60)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# The process starts hidden to have no console window. Windows applies that to
# the first window too, so the form needs a second, explicit show.
$native = Add-Type -PassThru -Name Native -Namespace Pata -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);'
function Record($text) { [IO.File]::AppendAllText($Log, $text + "`n") }
$form = New-Object Windows.Forms.Form
$form.Text = $Title; $form.StartPosition = 'Manual'; $form.KeyPreview = $true
$form.Location = New-Object Drawing.Point $X, $Y; $form.ClientSize = New-Object Drawing.Size 520, 420
$menu = New-Object Windows.Forms.MenuStrip
$file = New-Object Windows.Forms.ToolStripMenuItem 'Arquivo'
$item = New-Object Windows.Forms.ToolStripMenuItem 'Registrar'
$item.add_Click({ Record 'menu' }); [void]$file.DropDownItems.Add($item); [void]$menu.Items.Add($file)
$form.MainMenuStrip = $menu
$name = New-Object Windows.Forms.TextBox
$name.AccessibleName = 'Nome'; $name.SetBounds(20, 40, 220, 26)
$name.add_TextChanged({ Record ('nome=' + $name.Text) })
$name.add_KeyDown({ param($s, $e) if ($e.KeyCode -eq 'Return') { Record 'enter' } })
$count = New-Object Windows.Forms.Button
$count.Text = 'Contar'; $count.SetBounds(260, 38, 100, 30); $script:n = 0
$count.add_Click({ $script:n++; $count.Text = "Contado $script:n"; Record "clique=$script:n" })
$list = New-Object Windows.Forms.ListBox
$list.AccessibleName = 'Lista'; $list.SetBounds(20, 80, 220, 300)
1..200 | ForEach-Object { [void]$list.Items.Add("Item $_") }
$area = New-Object Windows.Forms.Panel
$area.AccessibleName = 'Area'; $area.BackColor = 'SteelBlue'; $area.SetBounds(260, 80, 240, 300)
$area.add_MouseDown({ param($s, $e) Record "baixo=$($e.X),$($e.Y),$($e.Button)" })
$area.add_MouseUp({ param($s, $e) Record "cima=$($e.X),$($e.Y),$($e.Button)" })
$form.Controls.AddRange(@($name, $count, $list, $area, $menu))
$timer = New-Object Windows.Forms.Timer; $timer.Interval = 100; $script:top = 0
$timer.add_Tick({ if ($list.TopIndex -ne $script:top) { $script:top = $list.TopIndex; Record "topo=$script:top" } })
$form.add_Shown({ [void]$native::ShowWindow($form.Handle, 5); $timer.Start(); Record "janela=$($form.Handle)" })
[Windows.Forms.Application]::Run($form)
