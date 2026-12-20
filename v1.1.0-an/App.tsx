import React, { useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { View, Text, TouchableOpacity, Alert, StyleSheet } from 'react-native';
import * as Notifications from 'expo-notifications';
import { TodoProvider, useTodos } from './src/context/TodoContext';
import { GroupProvider } from './src/context/GroupContext';
import { SyncProvider } from './src/context/SyncContext';
import { ReminderProvider, readNotificationTodoId } from './src/context/ReminderContext';
import { TodoList } from './src/components/TodoList';
import { AddTodoModal } from './src/components/AddTodoModal';
import { EditTodoModal } from './src/components/EditTodoModal';
import { TodoDetailModal } from './src/components/TodoDetailModal';
import { GroupManagerModal } from './src/components/GroupManagerModal';
import { SyncStatusFooter } from './src/components/SyncStatusFooter';
import { SyncSettingsModal } from './src/components/SyncSettingsModal';
import { ReminderSettingsModal } from './src/components/ReminderSettingsModal';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { ProjectProvider } from './src/context/ProjectContext';
import { ProjectScreen } from './src/components/ProjectScreen';
import { syncWidgetSummary } from './src/utils/widgetSummary';
import type { Todo } from '@hengsch/shared-types';

// 前台也展示通知，避免用户以为提醒没到
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false })
});

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function AppContent(): React.ReactElement {
  const [section, setSection] = useState<'tasks' | 'projects'>('tasks');
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isGroupOpen, setIsGroupOpen] = useState(false);
  const [isSyncOpen, setIsSyncOpen] = useState(false);
  const [isReminderOpen, setIsReminderOpen] = useState(false);
  const { state, allTodos, isInitialized, deleteTodo } = useTodos();
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null);
  const [detailTodo, setDetailTodo] = useState<Todo | null>(null);
  const handledColdResponseRef = useRef(false);

  const openTodoById = (id: string) => {
    const todo = allTodos.find((item) => item.id === id && !item.deleted);
    if (!todo) return;
    setDetailTodo(todo);
    setIsDetailOpen(true);
  };

  // 小组件摘要：初始化完成与任务变化后同步（只读，不影响数据）
  useEffect(() => {
    if (!isInitialized) return;
    syncWidgetSummary(allTodos);
  }, [isInitialized, allTodos]);

  // 通知点击：冷启动只读一次 last response；运行中监听新 response
  useEffect(() => {
    if (!isInitialized) return;
    let alive = true;
    if (!handledColdResponseRef.current) {
      handledColdResponseRef.current = true;
      Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (!alive) return;
          const id = readNotificationTodoId(response);
          if (id) openTodoById(id);
          return Notifications.clearLastNotificationResponseAsync();
        })
        .catch(() => undefined);
    }
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const id = readNotificationTodoId(response);
      if (id) openTodoById(id);
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    });
    return () => { alive = false; sub.remove(); };
  }, [isInitialized, allTodos]);

  const handleDetail = (todo: Todo) => {
    setDetailTodo(todo);
    setIsDetailOpen(true);
  };

  const handleDetailEdit = (todo: Todo) => {
    setIsDetailOpen(false);
    setDetailTodo(null);
    setEditingTodo(todo);
    setIsEditOpen(true);
  };

  const handleDetailDelete = (todo: Todo) => {
    Alert.alert('删除待办', '确定要删除这个待办事项吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          deleteTodo(todo.id);
          setIsDetailOpen(false);
          setDetailTodo(null);
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.toolbarBtn} onPress={() => setIsAddOpen(true)}>
          <Text style={styles.toolbarBtnText}>＋</Text>
        </TouchableOpacity>
        <Text style={styles.toolbarTitle}>HENGSCH TODO</Text>
        <View style={styles.toolbarActions}>
          <TouchableOpacity style={styles.toolbarBtn} onPress={() => setIsReminderOpen(true)} aria-label="提醒设置">
            <Text style={styles.toolbarBtnTextSm}>ALR</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.toolbarBtn} onPress={() => setIsGroupOpen(true)}>
            <Text style={styles.toolbarBtnTextSm}>GRP</Text>
          </TouchableOpacity>
        </View>
      </View>
      <View style={styles.sectionTabs}>
        <TouchableOpacity style={[styles.sectionTab, section === 'tasks' && styles.sectionTabActive]} onPress={() => setSection('tasks')}><Text style={[styles.sectionTabText, section === 'tasks' && styles.sectionTabTextActive]}>待办</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.sectionTab, section === 'projects' && styles.sectionTabActive]} onPress={() => setSection('projects')}><Text style={[styles.sectionTabText, section === 'projects' && styles.sectionTabTextActive]}>项目</Text></TouchableOpacity>
      </View>
      {section === 'projects' ? <ProjectScreen /> : <>
      <View style={styles.statsStrip}>
        <View style={styles.statsLeft}>
          <Text style={styles.statsNumber}>{pad(state.todos.filter((t) => t.status === 'pending').length)}</Text>
          <Text style={styles.statsUnit}>PEND</Text>
        </View>
        <Text style={styles.statsMeta}>
          {pad(state.todos.filter((t) => t.status === 'completed').length)} DONE · {pad(state.todos.length)} TOTAL
        </Text>
      </View>
      <TodoList onDetail={handleDetail} />
      <SyncStatusFooter onPress={() => setIsSyncOpen(true)} />
      <AddTodoModal isOpen={isAddOpen} onClose={() => setIsAddOpen(false)} />
      <EditTodoModal
        isOpen={isEditOpen}
        onClose={() => {
          setIsEditOpen(false);
          setEditingTodo(null);
        }}
        todo={editingTodo}
      />
      <TodoDetailModal
        isOpen={isDetailOpen}
        onClose={() => {
          setIsDetailOpen(false);
          setDetailTodo(null);
        }}
        todo={detailTodo}
        onEdit={handleDetailEdit}
        onDelete={handleDetailDelete}
      />
      <GroupManagerModal isOpen={isGroupOpen} onClose={() => setIsGroupOpen(false)} />
      <SyncSettingsModal isOpen={isSyncOpen} onClose={() => setIsSyncOpen(false)} />
      <ReminderSettingsModal isOpen={isReminderOpen} onClose={() => setIsReminderOpen(false)} />
      </>}
    </View>
  );
}

export default function App(): React.ReactElement {
  return (
    <ErrorBoundary>
      <GroupProvider>
        <TodoProvider>
          <SyncProvider>
            <ProjectProvider>
              <ReminderProvider>
                <AppContent />
              </ReminderProvider>
            </ProjectProvider>
          </SyncProvider>
        </TodoProvider>
      </GroupProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAFAF7',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 44,
    paddingBottom: 10,
    backgroundColor: '#FAFAF7',
  },
  toolbarBtn: {
    width: 44,
    height: 44,
    borderRadius: 0,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbarActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toolbarBtnText: {
    fontSize: 20,
    fontWeight: '400',
    color: '#111111',
  },
  toolbarBtnTextSm: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
    color: '#111111',
  },
  toolbarTitle: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 3,
    color: '#111111',
  },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 10,
    borderBottomWidth: 1.5,
    borderBottomColor: '#111111',
  },
  sectionTabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#111111',
    paddingHorizontal: 24,
  },
  sectionTab: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: 'transparent',
  },
  sectionTabActive: {
    borderColor: '#111111',
    backgroundColor: '#111111',
  },
  sectionTabText: {
    fontFamily: 'monospace',
    fontSize: 11,
    letterSpacing: 1,
    color: '#111111',
  },
  sectionTabTextActive: {
    color: '#FAFAF7',
  },
  statsLeft: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  statsNumber: {
    fontSize: 36,
    fontWeight: '700',
    color: '#111111',
    letterSpacing: -1,
    lineHeight: 40,
  },
  statsUnit: {
    fontFamily: 'monospace',
    fontSize: 10,
    letterSpacing: 1.5,
    color: '#8A8A85',
    marginLeft: 8,
    marginBottom: 5,
  },
  statsMeta: {
    fontFamily: 'monospace',
    fontSize: 10,
    letterSpacing: 1,
    color: '#8A8A85',
    marginBottom: 5,
  },
});
