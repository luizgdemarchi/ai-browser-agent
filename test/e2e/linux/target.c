// Two separate processes let the test observe which GTK app actually got input.
#include <gtk/gtk.h>

static void changed(GtkEntry *entry, gpointer data) {
  g_print("entry=%s\n", gtk_entry_get_text(entry));
}
static gboolean key_pressed(GtkWidget *widget, GdkEventKey *event, gpointer data) {
  if (event->keyval == GDK_KEY_End) g_print("end-key\n");
  return FALSE;
}
static void clicked(GtkButton *button, gpointer data) {
  g_print("clicked\n");
}
int main(int argc, char **argv) {
  gtk_init(&argc, &argv);
  GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_title(GTK_WINDOW(window), argv[1]);
  gtk_window_set_default_size(GTK_WINDOW(window), 360, 180);
  GtkWidget *box = gtk_box_new(GTK_ORIENTATION_VERTICAL, 8);
  GtkWidget *entry = gtk_entry_new();
  atk_object_set_name(gtk_widget_get_accessible(entry), "PataField");
  GtkWidget *button = gtk_button_new_with_label("PataSubmit");
  gtk_container_add(GTK_CONTAINER(window), box);
  gtk_container_add(GTK_CONTAINER(box), entry);
  gtk_container_add(GTK_CONTAINER(box), button);
  g_signal_connect(entry, "changed", G_CALLBACK(changed), NULL);
  g_signal_connect(button, "clicked", G_CALLBACK(clicked), NULL);
  g_signal_connect(window, "key-press-event", G_CALLBACK(key_pressed), NULL);
  gtk_widget_show_all(window);
  gtk_main();
  return 0;
}
