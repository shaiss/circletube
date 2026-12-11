import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import NotFound from "@/pages/not-found";
import HomePage from "@/pages/home-page";
import AuthPage from "@/pages/auth-page";
import AiFollowersPage from "@/pages/ai-followers-page";
import CirclesPage from "@/pages/circles-page";
import LabsPage from "@/pages/labs-page";
import LabDetailPage from "@/pages/lab-detail-page";
import FollowerConfigPage from "@/pages/follower-config-page";
import UserProfilePage from "@/pages/user-profile-page";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { ProtectedRoute } from "@/lib/protected-route";
import { createWebSocket, closeWebSocket } from "@/lib/websocket";
import { useEffect, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { TourProvider } from "@/components/tour/tour-context";
import { PaletteProvider } from "@/hooks/use-palette";

function Router() {
  return (
    <Switch>
      <ProtectedRoute path="/" component={HomePage} />
      <ProtectedRoute path="/ai-followers" component={AiFollowersPage} />
      <ProtectedRoute path="/circles" component={CirclesPage} />
      <ProtectedRoute path="/labs" component={LabsPage} />
      <ProtectedRoute path="/labs/:id" component={LabDetailPage} />
      <ProtectedRoute path="/ai-followers/config/:id" component={FollowerConfigPage} />
      <ProtectedRoute path="/profile" component={UserProfilePage} />
      <Route path="/auth" component={AuthPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function MainApp() {
  const { user } = useAuth();

  const [wsConnectionFailed, setWsConnectionFailed] = useState(false);
  
  // Subscribe to WebSocket connection errors
  useEffect(() => {
    const errorHandler = () => {
      setWsConnectionFailed(true);
    };
    
    window.addEventListener('websocket-connection-failed', errorHandler);
    
    return () => {
      window.removeEventListener('websocket-connection-failed', errorHandler);
    };
  }, []);
  
  // WebSocket connection. The server authenticates /ws from the session
  // cookie at upgrade time (#14), so no token or in-band auth message is sent.
  useEffect(() => {
    // Only create WebSocket connection when user is authenticated
    if (user) {
      console.log('User authenticated, creating WebSocket connection');
      
      // Reset connection failed state on new attempt
      setWsConnectionFailed(false);
      
      // Create the WebSocket connection (reconnect/backoff lives in lib/websocket)
      createWebSocket();
      
      return () => {
        console.log('Cleaning up WebSocket connection');
        closeWebSocket();
      };
    }
  }, [user?.id]); // Only recreate when the logged-in user changes
  
  // Message to show if WebSocket connection fails
  const { toast } = useToast();
  
  useEffect(() => {
    if (wsConnectionFailed) {
      // Use toast to inform user about WebSocket connection failure
      // This is non-blocking so users can still use the app
      toast({
        title: "Real-time updates unavailable",
        description: "Some features like instant notifications may not work. The app will still function normally.",
        variant: "destructive",
        duration: 5000
      });
    }
  }, [wsConnectionFailed, toast]);

  return (
    <>
      <Router />
      <Toaster />
    </>
  );
}

function App() {
  return (
    <PaletteProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <TourProvider>
            <MainApp />
          </TourProvider>
        </AuthProvider>
      </QueryClientProvider>
    </PaletteProvider>
  );
}

export default App;